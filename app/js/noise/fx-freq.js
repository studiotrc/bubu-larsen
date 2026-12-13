// Traitements fréquentiels : filtres, filtres en peigne, formants, décalage de fréquence, modulation en anneau.
import { P, PCHOICE, lerp, clamp, TAU, Biquad, DelayLine, DCBlock } from './core.js';
import { FXNode, mixd, dbg } from './node.js';

const mk = (id, label, family, params, create, intensity) => { const def = { id, label, family, params, intensity }; def.create = (sr, seed) => create(def, sr, seed); return def; };
const FQ = {};

/** Filtre à un biquad (stéréo) : lowpass / highpass / bandpass / notch / résonant. */
class BiquadFX extends FXNode {
  constructor(def, sr, seed, type) { super(def, sr, seed); this.type = type; this.f = [new Biquad(), new Biquad()]; }
  ctl(q) {
    const type = this.type, f0 = q.cutoff, Q = type === 'bp' || type === 'notch' ? Math.max(0.3, f0 / Math.max(20, q.width)) : q.res;
    for (const f of this.f) f.set(type === 'resonant' ? 'bp' : type, f0, Q, 0, this.sr);
    this.drive = dbg(q.drive || 0);
  }
  run(iL, iR, oL, oR, o, m, q) {
    const res = this.type === 'resonant';
    for (let ch = 0; ch < 2; ch++) {
      const ib = ch ? iR : iL, ob = ch ? oR : oL, f = this.f[ch];
      for (let i = o; i < o + m; i++) {
        const x = ib[i]; let y;
        if (res) { y = f.process(Math.tanh(x * this.drive)) * (0.6 + q.res * 0.06) + x * (1 - q.mix); y = Math.tanh(y) ; y = x + (y - x) * q.mix; }
        else { y = f.process(x); y = this.type === 'lp' || this.type === 'hp' ? (q.drive ? Math.tanh(y * this.drive) / Math.max(1, Math.tanh(this.drive) * 0.9) : y) : y; y = x + (y - x) * q.mix; }
        ob[i] = y;
      }
    }
  }
  clear() { for (const f of this.f) f.reset(); }
}
const mixP = P('mix', 'Dry / Wet', 0, 1, 1);
FQ.lowpass = mk('lowpass', 'Low-pass', 'filter', [P('cutoff', 'Fréquence de coupure', 40, 18000, 1800, { curve: 'exp', unit: 'Hz' }), P('res', 'Résonance', 0.5, 14, 1.2), P('drive', 'Saturation du filtre', 0, 24, 0, { unit: 'dB' }), mixP],
  (d, sr, s) => new BiquadFX(d, sr, s, 'lp'), (t) => ({ cutoff: 9000 * (120 / 9000) ** t, res: lerp(0.8, 8, t) }));
FQ.highpass = mk('highpass', 'High-pass', 'filter', [P('cutoff', 'Fréquence de coupure', 20, 12000, 300, { curve: 'exp', unit: 'Hz' }), P('res', 'Résonance', 0.5, 14, 1.2), P('drive', 'Saturation du filtre', 0, 24, 0, { unit: 'dB' }), mixP],
  (d, sr, s) => new BiquadFX(d, sr, s, 'hp'), (t) => ({ cutoff: lerp(100, 2500, t), res: lerp(0.8, 6, t) }));
FQ.bandpass = mk('bandpass', 'Band-pass', 'filter', [P('cutoff', 'Fréquence centrale', 60, 12000, 900, { curve: 'exp', unit: 'Hz' }), P('width', 'Largeur de bande', 30, 8000, 600, { curve: 'exp', unit: 'Hz' }), mixP],
  (d, sr, s) => new BiquadFX(d, sr, s, 'bp'), (t) => ({ width: 4000 * (60 / 4000) ** t, mix: lerp(0.6, 1, t) }));
FQ.notch = mk('notch', 'Notch', 'filter', [P('cutoff', 'Fréquence rejetée', 60, 12000, 1200, { curve: 'exp', unit: 'Hz' }), P('width', 'Largeur', 30, 8000, 500, { curve: 'exp', unit: 'Hz' }), mixP],
  (d, sr, s) => new BiquadFX(d, sr, s, 'notch'), (t) => ({ width: lerp(300, 3000, t), mix: 1 }));
FQ.resonant = mk('resonant', 'Filtre résonant', 'resonance', [P('cutoff', 'Fréquence', 60, 8000, 700, { curve: 'exp', unit: 'Hz' }), P('res', 'Résonance', 2, 40, 14), P('drive', 'Excitation', 0, 30, 10, { unit: 'dB' }), mixP],
  (d, sr, s) => new BiquadFX(d, sr, s, 'resonant'), (t) => ({ res: lerp(5, 35, t), drive: lerp(6, 24, t), mix: lerp(0.4, 1, t) }));

/** Filtre en peigne (retours positifs, négatifs, ou les deux). */
class Comb extends FXNode {
  constructor(def, sr, seed) { super(def, sr, seed); this.dl = [new DelayLine(sr / 20 + 8), new DelayLine(sr / 20 + 8)]; this.dmp = [0, 0]; this.dc = [new DCBlock(sr), new DCBlock(sr)]; }
  run(iL, iR, oL, oR, o, m, q) {
    const d = clamp(this.sr / q.freq, 2, this.sr / 20), fb = q.feedback, k = 0.15 + 0.8 * (1 - q.damp);
    for (let ch = 0; ch < 2; ch++) {
      const ib = ch ? iR : iL, ob = ch ? oR : oL, dl = this.dl[ch];
      const dd = d * (ch ? 1.003 : 1);
      for (let i = o; i < o + m; i++) {
        const x = ib[i], dly = dl.readHermite(dd); let y;
        this.dmp[ch] += (dly - this.dmp[ch]) * k;
        if (q.mode === 0) { dl.write(x); y = x + dly * fb; }
        else if (q.mode === 1) { y = x + this.dmp[ch] * fb; y = this.dc[ch].process(Math.tanh(y * 0.9) / 0.9); dl.write(y); }
        else { y = x - dly * fb; dl.write(x + this.dmp[ch] * fb * 0.9); }
        ob[i] = x + (y * (q.mode === 1 ? 0.7 : 0.8) - x) * q.mix;
      }
    }
  }
  clear() { this.dl[0].reset(); this.dl[1].reset(); this.dmp = [0, 0]; for (const d of this.dc) d.reset(); }
}
FQ.comb = mk('comb', 'Filtre en peigne', 'resonance', [P('freq', 'Hauteur', 40, 4000, 220, { curve: 'exp', unit: 'Hz' }), P('feedback', 'Résonance', 0, 0.97, 0.7), P('damp', 'Amortissement', 0, 1, 0.3), PCHOICE('mode', 'Mode', ['Anticipé', 'Résonant', 'Creux (négatif)'], 1), mixP],
  (d, sr, s) => new Comb(d, sr, s), (t) => ({ feedback: lerp(0.4, 0.93, t), mix: lerp(0.5, 1, t) }));

/** Filtre à formants : trois résonances qui glissent entre les voyelles a, e, i, o, u. */
const VOWELS = [[800, 1150, 2900], [400, 1600, 2700], [350, 1700, 2700], [450, 800, 2830], [325, 700, 2530]];
export function vowelFormants(v) { v = clamp(v, 0, 4); const i = Math.min(3, Math.floor(v)), f = v - i; return VOWELS[i].map((a, k) => a + (VOWELS[i + 1][k] - a) * f); }
class Formant extends FXNode {
  constructor(def, sr, seed) { super(def, sr, seed); this.f = [0, 1].map(() => [new Biquad(), new Biquad(), new Biquad()]); }
  ctl(q) { const fm = vowelFormants(q.vowel).map((f) => f * q.shift); for (const set of this.f) for (let k = 0; k < 3; k++) set[k].set('bp', fm[k], q.q * (k === 0 ? 1 : 1.3), 0, this.sr); }
  run(iL, iR, oL, oR, o, m, q) {
    for (let ch = 0; ch < 2; ch++) {
      const ib = ch ? iR : iL, ob = ch ? oR : oL, set = this.f[ch];
      for (let i = o; i < o + m; i++) { const x = ib[i]; const y = (set[0].process(x) + set[1].process(x) * 0.7 + set[2].process(x) * 0.4) * (1.6 + q.q * 0.12); ob[i] = x + (y - x) * q.mix; }
    }
  }
  clear() { for (const s of this.f) for (const f of s) f.reset(); }
}
FQ.formant = mk('formant', 'Filtre à formants', 'resonance', [P('vowel', 'Voyelle (a e i o u)', 0, 4, 0.8), P('q', 'Résonance', 2, 24, 8), P('shift', 'Décalage (taille du « conduit »)', 0.5, 2, 1, { curve: 'exp' }), mixP],
  (d, sr, s) => new Formant(d, sr, s), (t) => ({ q: lerp(5, 18, t), mix: lerp(0.6, 1, t), vowel: lerp(0.3, 3.6, t) }));

/** Décalage de fréquence (bande latérale unique, via deux chaînes d'all-pass — approximation de Hilbert d'ordre 4+4). */
const HA = [0.6923878, 0.9360654322959, 0.9882295226860, 0.9987488452737], HB = [0.4021921162426, 0.8561710882420, 0.9722909545651, 0.9952884791278];
class AP2 { constructor(a) { this.a2 = a * a; this.x1 = 0; this.x2 = 0; this.y1 = 0; this.y2 = 0; } process(x) { const y = this.a2 * (x + this.y2) - this.x2; this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y; return y; } }
class FreqShift extends FXNode {
  constructor(def, sr, seed) { super(def, sr, seed); this.ch = [0, 1].map(() => ({ a: HA.map((c) => new AP2(c)), b: HB.map((c) => new AP2(c)), d: 0, fb: 0 })); this.ph = 0; }
  run(iL, iR, oL, oR, o, m, q) {
    const inc = TAU * q.shift / this.sr;
    for (let i = o; i < o + m; i++) {
      this.ph += inc; if (this.ph > TAU) this.ph -= TAU; else if (this.ph < -TAU) this.ph += TAU;
      const c = Math.cos(this.ph), s = Math.sin(this.ph);
      for (let ch = 0; ch < 2; ch++) {
        const st = this.ch[ch], x = (ch ? iR : iL)[i] + st.fb * q.feedback;
        let a = x; for (const f of st.a) a = f.process(a);
        let b = x; for (const f of st.b) b = f.process(b); const bd = st.d; st.d = b; b = bd;
        const y = a * c + b * s;
        st.fb = Math.tanh(y) * 0.9;
        const xr = (ch ? iR : iL)[i];
        (ch ? oR : oL)[i] = xr + (y - xr) * q.mix;
      }
    }
  }
  clear() { for (const st of this.ch) { st.a = HA.map((c) => new AP2(c)); st.b = HB.map((c) => new AP2(c)); st.d = 0; st.fb = 0; } }
}
FQ.freqshift = mk('freqshift', 'Décalage de fréquence', 'spectral', [P('shift', 'Décalage', -1200, 1200, 80, { unit: 'Hz' }), P('feedback', 'Réinjection', 0, 0.85, 0), mixP],
  (d, sr, s) => new FreqShift(d, sr, s), (t) => ({ shift: lerp(15, 600, t), feedback: lerp(0, 0.5, t), mix: lerp(0.5, 1, t) }));

/** Modulation en anneau : porteuse sinus, carrée ou triangle, avec dérive de l'oscillateur. */
class RingMod extends FXNode {
  constructor(def, sr, seed) { super(def, sr, seed); this.ph = 0; this.dr = 0; this.drT = 0; this.cnt = 0; }
  run(iL, iR, oL, oR, o, m, q) {
    for (let i = o; i < o + m; i++) {
      if (--this.cnt <= 0) { this.cnt = Math.round(this.sr * 0.03); this.drT = (this.r() - 0.5) * 2; }
      this.dr += (this.drT - this.dr) * 0.002;
      this.ph += (q.freq * (1 + this.dr * q.drift * 0.2)) / this.sr; this.ph -= Math.floor(this.ph);
      let c; if (q.shape === 0) c = Math.sin(TAU * this.ph); else if (q.shape === 1) c = this.ph < 0.5 ? 1 : -1; else c = 4 * Math.abs(this.ph - 0.5) - 1;
      for (let ch = 0; ch < 2; ch++) { const x = (ch ? iR : iL)[i]; (ch ? oR : oL)[i] = x + (x * c * (ch ? 0.96 : 1) - x) * q.mix; }
    }
  }
  clear() { this.ph = 0; }
}
FQ.ringmod = mk('ringmod', 'Modulation en anneau', 'spectral', [P('freq', 'Fréquence porteuse', 5, 5000, 180, { curve: 'exp', unit: 'Hz' }), PCHOICE('shape', 'Forme', ['Sinus', 'Carré', 'Triangle'], 0), P('drift', 'Dérive', 0, 1, 0.1), mixP],
  (d, sr, s) => new RingMod(d, sr, s), (t) => ({ freq: 40 * 50 ** t, mix: lerp(0.5, 1, t), drift: t * 0.5 }));

export const FREQ_FX = FQ;
