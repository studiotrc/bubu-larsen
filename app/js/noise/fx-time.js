// Traitements temporels et spatiaux : delays, réverbérations (dont métallique et queue infinie), pitch shifting, freeze, modulation stéréo.
// Toute boucle de réinjection est bornée (saturation douce dans la boucle + blocage du continu) : aucune accumulation incontrôlée.
import { P, PCHOICE, PBOOL, lerp, clamp, TAU, DelayLine, DCBlock, OnePole, Biquad, gauss } from './core.js';
import { FXNode, dbg } from './node.js';

const mk = (id, label, family, params, create, intensity) => { const def = { id, label, family, params, intensity }; def.create = (sr, seed) => create(def, sr, seed); return def; };
const TM = {};
const mixP = P('mix', 'Dry / Wet', 0, 1, 0.5);
const tanh = Math.tanh;

// ---------- Delay (stéréo, ping-pong, amortissement) ----------
class Delay extends FXNode {
  constructor(def, sr, seed) { super(def, sr, seed); this.dl = [new DelayLine(sr * 2.1), new DelayLine(sr * 2.1)]; this.lp = [new OnePole(sr, 6000), new OnePole(sr, 6000)]; this.dc = [new DCBlock(sr), new DCBlock(sr)]; this.cur = [0, 0]; }
  ctl(q) { this.lp[0].setHz(q.tone); this.lp[1].setHz(q.tone); }
  run(iL, iR, oL, oR, o, m, q) {
    const d = clamp(q.time * 0.001 * this.sr, 2, this.sr * 2), fb = q.feedback, pp = q.pingpong;
    for (let i = o; i < o + m; i++) {
      const xl = iL[i], xr = iR[i];
      const dl = this.dl[0].readHermite(d), dr = this.dl[1].readHermite(d);
      // ping-pong : une part du retour croise les canaux
      const fL = dl * (1 - pp) + dr * pp, fR = dr * (1 - pp) + dl * pp;
      const wl = this.dc[0].process(tanh(this.lp[0].process(fL * fb) * 1.1) / 1.1), wr = this.dc[1].process(tanh(this.lp[1].process(fR * fb) * 1.1) / 1.1);
      this.dl[0].write(xl + wl); this.dl[1].write(xr + wr);
      oL[i] = xl + (dl - xl) * q.mix; oR[i] = xr + (dr - xr) * q.mix;
    }
  }
  clear() { for (const k of [0, 1]) { this.dl[k].reset(); this.lp[k].reset(); this.dc[k].reset(); } }
}
TM.delay = mk('delay', 'Delay', 'time', [P('time', 'Temps', 5, 1800, 380, { curve: 'exp', unit: 'ms' }), P('feedback', 'Réinjection', 0, 0.95, 0.5), P('tone', 'Amortissement (aigus)', 500, 16000, 5000, { curve: 'exp', unit: 'Hz' }), P('pingpong', 'Ping-pong', 0, 1, 0.5), mixP],
  (d, sr, s) => new Delay(d, sr, s), (t) => ({ feedback: lerp(0.3, 0.9, t), mix: lerp(0.3, 0.7, t) }));

// ---------- Multitap ----------
class Multitap extends FXNode {
  constructor(def, sr, seed) { super(def, sr, seed); this.dl = [new DelayLine(sr * 2.2), new DelayLine(sr * 2.2)]; this.dc = [new DCBlock(sr), new DCBlock(sr)]; }
  run(iL, iR, oL, oR, o, m, q) {
    const sp = q.spacing * 0.001 * this.sr, n = q.taps, fb = q.feedback;
    for (let i = o; i < o + m; i++) {
      for (let ch = 0; ch < 2; ch++) {
        const x = (ch ? iR : iL)[i]; let acc = 0, g = 1, last = 0;
        for (let k = 1; k <= n; k++) {
          const pan = q.spread * ((k % 2) ? 1 : -1) * (ch ? -1 : 1);
          const w = 1 - Math.max(0, pan) * 0.9; g *= q.decay;
          const v = this.dl[ch].read(clamp(sp * k * (1 + 0.013 * k * (ch ? 1 : 0)), 2, this.sr * 2.1)); last = v;
          acc += v * g * w * 0.7;
        }
        this.dl[ch].write(this.dc[ch].process(tanh(x + last * fb)));
        (ch ? oR : oL)[i] = x + acc * q.mix * 1.6;
      }
    }
  }
  clear() { for (const k of [0, 1]) { this.dl[k].reset(); this.dc[k].reset(); } }
}
TM.multitap = mk('multitap', 'Delay multitap', 'time', [P('taps', 'Nombre de répétitions', 2, 8, 5, { curve: 'int' }), P('spacing', 'Espacement', 15, 400, 110, { curve: 'exp', unit: 'ms' }), P('decay', 'Décroissance', 0.4, 1, 0.8), P('spread', 'Dispersion stéréo', 0, 1, 0.6), P('feedback', 'Réinjection', 0, 0.8, 0.25), mixP],
  (d, sr, s) => new Multitap(d, sr, s), (t) => ({ taps: Math.round(lerp(3, 8, t)), decay: lerp(0.6, 0.95, t), mix: lerp(0.4, 0.9, t) }));

// ---------- Reverse delay : morceaux relus à l'envers, fondus enchaînés ----------
class ReverseDelay extends FXNode {
  constructor(def, sr, seed) { super(def, sr, seed); this.n = Math.round(sr * 2.1); this.buf = [new Float32Array(this.n), new Float32Array(this.n)]; this.w = 0; this.ph = 0; this.dc = [new DCBlock(sr), new DCBlock(sr)]; this.fbv = [0, 0]; }
  run(iL, iR, oL, oR, o, m, q) {
    const L = Math.max(256, Math.round(q.time * 0.001 * this.sr)), n = this.n;
    for (let i = o; i < o + m; i++) {
      const ph = this.ph / L, ph2 = (this.ph + L / 2) % L / L; // deux lecteurs décalés d'une demi-période
      const w1 = Math.sin(Math.PI * ph) ** 2, w2 = Math.sin(Math.PI * ph2) ** 2;
      const p1 = (this.w - Math.floor(this.ph) - 1 + n * 2) % n, p2 = (this.w - Math.floor((this.ph + L / 2) % L) - 1 + n * 2) % n;
      for (let ch = 0; ch < 2; ch++) {
        const x = (ch ? iR : iL)[i], v = this.buf[ch][p1] * w1 + this.buf[ch][p2] * w2;
        this.buf[ch][this.w] = this.dc[ch].process(tanh(x + v * q.feedback));
        (ch ? oR : oL)[i] = x + (v - x) * q.mix;
      }
      this.w = (this.w + 1) % n; this.ph = (this.ph + 1) % L;
    }
  }
  clear() { this.buf[0].fill(0); this.buf[1].fill(0); this.ph = 0; for (const d of this.dc) d.reset(); }
}
TM.reversedelay = mk('reversedelay', 'Delay inversé', 'time', [P('time', 'Longueur de tranche', 60, 1800, 500, { curve: 'exp', unit: 'ms' }), P('feedback', 'Réinjection', 0, 0.9, 0.4), mixP],
  (d, sr, s) => new ReverseDelay(d, sr, s), (t) => ({ feedback: lerp(0.2, 0.8, t), mix: lerp(0.4, 0.9, t) }));

// ---------- Delay instable : temps modulé par une dérive aléatoire et un LFO ----------
class UnstableDelay extends FXNode {
  constructor(def, sr, seed) { super(def, sr, seed); this.dl = [new DelayLine(sr * 2.2), new DelayLine(sr * 2.2)]; this.dc = [new DCBlock(sr), new DCBlock(sr)]; this.ph = 0; this.rw = [0, 0]; this.rwT = [0, 0]; this.cnt = 0; }
  run(iL, iR, oL, oR, o, m, q) {
    const base = q.time * 0.001 * this.sr;
    for (let i = o; i < o + m; i++) {
      if (--this.cnt <= 0) { this.cnt = Math.round(this.sr * (0.02 + 0.2 / (0.2 + q.chaos))); this.rwT[0] = gauss(this.r); this.rwT[1] = gauss(this.r); }
      this.ph += TAU * q.rate / this.sr;
      for (let ch = 0; ch < 2; ch++) {
        this.rw[ch] += (this.rwT[ch] - this.rw[ch]) * 0.0008 * (1 + q.chaos * 6);
        const mod = Math.sin(this.ph + ch * 1.3) * q.wobble + this.rw[ch] * q.chaos * 0.8;
        const d = clamp(base * (1 + 0.5 * mod * 0.5) + mod * 6, 3, this.sr * 2.1);
        const x = (ch ? iR : iL)[i], v = this.dl[ch].readHermite(d);
        this.dl[ch].write(this.dc[ch].process(tanh(x + v * q.feedback)));
        (ch ? oR : oL)[i] = x + (v - x) * q.mix;
      }
    }
  }
  clear() { for (const k of [0, 1]) { this.dl[k].reset(); this.dc[k].reset(); } }
}
TM.unstabledelay = mk('unstabledelay', 'Delay instable', 'time', [P('time', 'Temps', 20, 1500, 320, { curve: 'exp', unit: 'ms' }), P('wobble', 'Vacillement (LFO)', 0, 1, 0.4), P('rate', 'Vitesse du LFO', 0.05, 8, 0.7, { curve: 'exp', unit: 'Hz' }), P('chaos', 'Dérive aléatoire', 0, 1, 0.4), P('feedback', 'Réinjection', 0, 0.92, 0.55), mixP],
  (d, sr, s) => new UnstableDelay(d, sr, s), (t) => ({ wobble: lerp(0.2, 1, t), chaos: lerp(0.2, 1, t), feedback: lerp(0.4, 0.85, t), mix: lerp(0.4, 0.8, t) }));

// ---------- Granular delay : grains lus dans une ligne à retard, hauteur et position dispersées ----------
class GranularDelay extends FXNode {
  constructor(def, sr, seed) { super(def, sr, seed); this.n = Math.round(sr * 2.4); this.buf = [new Float32Array(this.n), new Float32Array(this.n)]; this.w = 0; this.G = Array.from({ length: 24 }, () => ({ on: false, pos: 0, rate: 1, age: 0, len: 1, pan: 0 })); this.acc = 0; this.dc = [new DCBlock(sr), new DCBlock(sr)]; this.fb = [0, 0]; }
  spawn(q) {
    const g = this.G.find((x) => !x.on); if (!g) return; const r = this.r, sr = this.sr;
    const back = clamp((q.time + (r() * 2 - 1) * q.spread) * 0.001 * sr, 64, this.n - 4);
    g.rate = 2 ** ((r() * 2 - 1) * q.pitch / 12); g.len = Math.max(128, Math.round(q.size * 0.001 * sr)); g.pos = this.w - back; g.age = 0; g.on = true; g.pan = (r() * 2 - 1) * 0.8;
  }
  run(iL, iR, oL, oR, o, m, q) {
    const n = this.n, per = this.sr / q.density;
    for (let i = o; i < o + m; i++) {
      this.acc += 1; if (this.acc >= per) { this.acc -= per * (0.6 + this.r() * 0.8); this.spawn(q); }
      let aL = 0, aR = 0;
      for (const g of this.G) {
        if (!g.on) continue;
        const w = 0.5 - 0.5 * Math.cos(TAU * g.age / g.len); let p = g.pos; p = ((p % n) + n) % n; const i0 = Math.floor(p), f = p - i0, i1 = (i0 + 1) % n;
        const vl = this.buf[0][i0] + (this.buf[0][i1] - this.buf[0][i0]) * f, vr = this.buf[1][i0] + (this.buf[1][i1] - this.buf[1][i0]) * f;
        aL += vl * w * (1 - Math.max(0, g.pan)); aR += vr * w * (1 + Math.min(0, g.pan)); g.pos += g.rate; g.age++; if (g.age >= g.len) g.on = false;
      }
      aL *= 0.45; aR *= 0.45;
      this.buf[0][this.w] = this.dc[0].process(tanh(iL[i] + aL * q.feedback)); this.buf[1][this.w] = this.dc[1].process(tanh(iR[i] + aR * q.feedback));
      this.w = (this.w + 1) % n;
      oL[i] = iL[i] + (aL * 1.4 - iL[i]) * q.mix; oR[i] = iR[i] + (aR * 1.4 - iR[i]) * q.mix;
    }
  }
  clear() { this.buf[0].fill(0); this.buf[1].fill(0); for (const g of this.G) g.on = false; for (const d of this.dc) d.reset(); }
}
TM.granulardelay = mk('granulardelay', 'Delay granulaire', 'grain', [P('time', 'Retard central', 40, 1500, 400, { curve: 'exp', unit: 'ms' }), P('size', 'Taille des grains', 20, 400, 120, { curve: 'exp', unit: 'ms' }), P('density', 'Densité', 2, 60, 14, { curve: 'exp', unit: '/s' }), P('spread', 'Dispersion temporelle', 0, 600, 150, { unit: 'ms' }), P('pitch', 'Dispersion de hauteur', 0, 12, 3, { unit: 'demi-tons' }), P('feedback', 'Réinjection', 0, 0.9, 0.4), mixP],
  (d, sr, s) => new GranularDelay(d, sr, s), (t) => ({ density: lerp(8, 40, t), pitch: lerp(1, 9, t), spread: lerp(60, 450, t), feedback: lerp(0.3, 0.8, t), mix: lerp(0.5, 0.9, t) }));

// ---------- Réverbérations : peignes amortis + all-pass (Freeverb) ; variantes métallique et infinie ----------
const COMB_T = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617], AP_T = [556, 441, 341, 225];
const METAL_T = [147, 211, 263, 337, 401, 457, 521, 599];
class Reverb extends FXNode {
  constructor(def, sr, seed, kind) {
    super(def, sr, seed); this.kind = kind; const sc = sr / 44100;
    const T = kind === 'metal' ? METAL_T : COMB_T;
    this.combs = [0, 1].map((ch) => T.map((t, k) => ({ d: new DelayLine(Math.round(t * sc * 2.2 * (kind === 'infinite' ? 2.5 : 1)) + 40 + (ch ? 30 : 0)), len: Math.round(t * sc * (kind === 'metal' ? 1 : 1) + (ch ? 23 * sc : 0)), z: 0, lfo: this.r() * TAU })));
    this.aps = [0, 1].map((ch) => AP_T.map((t) => ({ d: new DelayLine(Math.round(t * sc) + 40 + (ch ? 23 : 0)), len: Math.round(t * sc + (ch ? 23 * sc : 0)) })));
    this.pre = [new DelayLine(sr * 0.25), new DelayLine(sr * 0.25)]; this.dc = [new DCBlock(sr), new DCBlock(sr)]; this.ph = 0; this.hp = [new OnePole(sr, 200), new OnePole(sr, 200)]; this.held = 0;
  }
  run(iL, iR, oL, oR, o, m, q) {
    const kind = this.kind, sc = q.size, damp = kind === 'metal' ? 0.08 + (1 - q.bright) * 0.5 : (kind === 'infinite' && q.hold ? q.damp * 0.05 : q.damp);
    const fb = kind === 'infinite' ? (q.hold ? 0.99995 : clamp(0.82 + q.decay * 0.1795, 0, 0.9985)) : kind === 'metal' ? clamp(0.7 + q.decay * 0.285, 0, 0.995) : clamp(0.7 + q.size * 0.28, 0, 0.985);
    const pd = Math.round((q.predelay || 0) * 0.001 * this.sr);
    const inG = kind === 'infinite' && q.hold ? 0.0 : 1;
    this.ph += TAU * 0.4 * m / this.sr;
    for (let i = o; i < o + m; i++) {
      const mono = (iL[i] + iR[i]) * 0.5 * (kind === 'metal' ? 0.5 : 0.03) * (kind === 'infinite' ? 0.9 : 1);
      this.pre[0].write(mono); const inp = pd > 2 ? this.pre[0].read(pd) : mono;
      let xL = 0, yR = 0;
      for (let ch = 0; ch < 2; ch++) {
        let acc = 0;
        for (const c of this.combs[ch]) {
          const L = clamp(c.len * (kind === 'metal' ? 0.3 + sc * 1.7 : 0.4 + sc * 0.8), 8, c.d.n - 6);
          const mod = kind === 'infinite' ? Math.sin(this.ph * 0.7 + c.lfo) * 5 : 0;
          const v = c.d.read(L + mod);
          c.z += (v - c.z) * (1 - damp * 0.95); const nz = tanh((inp * inG + c.z * fb) * (kind === 'metal' ? 1.0 : 1.0));
          c.d.write(nz); acc += v;
        }
        for (const a of this.aps[ch]) { const bz = a.d.read(Math.max(2, a.len * (kind === 'metal' ? 0.5 : 1))); const y = -acc + bz; a.d.write(acc + bz * 0.5); acc = y; }
        acc = this.dc[ch].process(acc);
        if (kind === 'metal') acc = acc * (0.8 + 0.2 * Math.sin(this.ph * 3 + ch));
        const wet = acc * (kind === 'metal' ? 0.55 : kind === 'infinite' ? 0.7 : 1.0);
        if (ch) yR = wet; else xL = wet;
      }
      const x = xL, y = yR, w = q.width ?? 1, mid = (x + y) * 0.5, side = (x - y) * 0.5 * w;
      const wl = mid + side, wr = mid - side;
      oL[i] = iL[i] + (wl - iL[i]) * q.mix; oR[i] = iR[i] + (wr - iR[i]) * q.mix;
    }
  }
  clear() { for (const ch of this.combs) for (const c of ch) { c.d.reset(); c.z = 0; } for (const ch of this.aps) for (const a of ch) a.d.reset(); for (const d of this.pre) d.reset(); for (const d of this.dc) d.reset(); }
}
TM.reverb = mk('reverb', 'Reverb', 'time', [P('size', 'Taille', 0.15, 1, 0.6), P('damp', 'Amortissement', 0, 1, 0.45), P('width', 'Largeur stéréo', 0, 1.5, 1), P('predelay', 'Pré-retard', 0, 120, 12, { unit: 'ms' }), mixP],
  (d, sr, s) => new Reverb(d, sr, s, 'room'), (t) => ({ size: lerp(0.4, 1, t), mix: lerp(0.3, 0.7, t) }));
TM.metalreverb = mk('metalreverb', 'Reverb métallique', 'resonance', [P('size', 'Taille de la « tôle »', 0.15, 1, 0.5), P('decay', 'Résonance', 0, 1, 0.7), P('bright', 'Brillance', 0, 1, 0.6), P('width', 'Largeur stéréo', 0, 1.5, 1), mixP],
  (d, sr, s) => new Reverb(d, sr, s, 'metal'), (t) => ({ decay: lerp(0.5, 1, t), size: lerp(0.3, 0.9, t), mix: lerp(0.4, 0.8, t) }));
TM.infinitedecay = mk('infinitedecay', 'Infinite Decay', 'time', [P('decay', 'Durée de la queue', 0, 1, 0.8), P('size', 'Taille', 0.2, 1, 0.8), P('damp', 'Assombrissement', 0, 1, 0.35), PBOOL('hold', 'Maintien infini', 0), P('width', 'Largeur stéréo', 0, 1.5, 1.2), mixP],
  (d, sr, s) => new Reverb(d, sr, s, 'infinite'), (t) => ({ decay: lerp(0.6, 1, t), mix: lerp(0.4, 0.8, t) }));

// ---------- Pitch shifting : deux lignes à retard à balayage en dents de scie, fondu entre les deux ----------
class PitchShift extends FXNode {
  constructor(def, sr, seed) { super(def, sr, seed); this.dl = [new DelayLine(sr * 0.5), new DelayLine(sr * 0.5)]; this.ph = 0; this.fb = [0, 0]; this.dc = [new DCBlock(sr), new DCBlock(sr)]; }
  run(iL, iR, oL, oR, o, m, q) {
    const ratio = 2 ** ((q.semitones + q.fine / 100) / 12), W = Math.max(64, q.window * 0.001 * this.sr), inc = (1 - ratio) / W;
    for (let i = o; i < o + m; i++) {
      this.ph += inc; this.ph -= Math.floor(this.ph);
      const p1 = this.ph, p2 = (this.ph + 0.5) % 1, g1 = Math.sin(Math.PI * p1) ** 2, g2 = Math.sin(Math.PI * p2) ** 2;
      for (let ch = 0; ch < 2; ch++) {
        const x = (ch ? iR : iL)[i], dl = this.dl[ch];
        const v = dl.readHermite(clamp(2 + p1 * W, 2, this.sr * 0.49)) * g1 + dl.readHermite(clamp(2 + p2 * W, 2, this.sr * 0.49)) * g2;
        dl.write(this.dc[ch].process(tanh(x + this.fb[ch] * q.feedback))); this.fb[ch] = v;
        (ch ? oR : oL)[i] = x + (v - x) * q.mix;
      }
    }
  }
  clear() { for (const k of [0, 1]) { this.dl[k].reset(); this.dc[k].reset(); this.fb[k] = 0; } }
}
TM.pitchshift = mk('pitchshift', 'Pitch shifting', 'time', [P('semitones', 'Transposition', -24, 24, -12, { unit: 'demi-tons' }), P('fine', 'Accord fin', -100, 100, 0, { unit: 'cents' }), P('window', 'Fenêtre', 20, 200, 70, { curve: 'exp', unit: 'ms' }), P('feedback', 'Réinjection (spirale)', 0, 0.85, 0), P('mix', 'Dry / Wet', 0, 1, 1)],
  (d, sr, s) => new PitchShift(d, sr, s), (t) => ({ semitones: Math.round(lerp(-5, -19, t)), feedback: lerp(0, 0.5, t), mix: lerp(0.5, 1, t) }));

// ---------- Freeze : capture la dernière tranche et la maintient en boucle (deux lecteurs en fondu) ----------
class Freeze extends FXNode {
  constructor(def, sr, seed) { super(def, sr, seed); this.n = Math.round(sr * 2.2); this.ring = [new Float32Array(this.n), new Float32Array(this.n)]; this.cap = [new Float32Array(this.n), new Float32Array(this.n)]; this.w = 0; this.filled = 0; this.state = 0; this.len = 0; this.p1 = 0; this.p2 = 0; this.fade = 0; this.jit = 0; }
  run(iL, iR, oL, oR, o, m, q) {
    const n = this.n, Lw = Math.max(512, Math.round(q.size * 0.001 * this.sr));
    for (let i = o; i < o + m; i++) {
      for (let ch = 0; ch < 2; ch++) this.ring[ch][this.w] = (ch ? iR : iL)[i];
      this.w = (this.w + 1) % n; if (this.filled < n) this.filled++;
      if (q.hold && this.state === 0 && this.filled >= Lw + 64) { // capture : copie de la dernière tranche
        this.len = Lw; for (let ch = 0; ch < 2; ch++) for (let k = 0; k < Lw; k++) this.cap[ch][k] = this.ring[ch][(this.w - Lw + k + n) % n];
        this.state = 1; this.p1 = 0; this.p2 = Lw / 2; this.fade = 0;
      }
      if (!q.hold && this.state === 1) { this.state = 0; }
      let wl = iL[i], wr = iR[i], gate = 0;
      if (this.state === 1) {
        const L = this.len; const a = Math.sin(Math.PI * (this.p1 / L)) ** 2, b = Math.sin(Math.PI * (this.p2 / L)) ** 2;
        const j = q.smear * 0.5 * (this.r() - 0.5);
        const i1 = Math.floor(this.p1) % L, i2 = Math.floor(this.p2) % L;
        wl = this.cap[0][i1] * a + this.cap[0][i2] * b; wr = this.cap[1][i1] * a + this.cap[1][i2] * b;
        const adv = 1 + j * 0.01 * 10; this.p1 += adv; this.p2 += adv; if (this.p1 >= L) this.p1 -= L; if (this.p2 >= L) this.p2 -= L;
        gate = 1;
      }
      this.fade += ((gate) - this.fade) * 0.0006;
      oL[i] = iL[i] * (1 - this.fade * q.mix) + wl * this.fade * q.mix * 1.0; oR[i] = iR[i] * (1 - this.fade * q.mix) + wr * this.fade * q.mix * 1.0;
    }
  }
  clear() { for (const k of [0, 1]) { this.ring[k].fill(0); this.cap[k].fill(0); } this.filled = 0; this.state = 0; this.fade = 0; }
}
TM.freeze = mk('freeze', 'Freeze', 'time', [PBOOL('hold', 'Geler', 1), P('size', 'Tranche gelée', 60, 2000, 400, { curve: 'exp', unit: 'ms' }), P('smear', 'Étalement', 0, 1, 0.3), P('mix', 'Dry / Wet', 0, 1, 1)],
  (d, sr, s) => new Freeze(d, sr, s), (t) => ({ hold: 1, smear: t, mix: lerp(0.6, 1, t) }));

// ---------- Modulation stéréo : auto-pan, largeur modulée, ou chorus de Haas ----------
class StereoMod extends FXNode {
  constructor(def, sr, seed) { super(def, sr, seed); this.ph = 0; this.dl = [new DelayLine(sr * 0.05), new DelayLine(sr * 0.05)]; }
  run(iL, iR, oL, oR, o, m, q) {
    for (let i = o; i < o + m; i++) {
      this.ph += TAU * q.rate / this.sr; const a = Math.sin(this.ph + q.phase * Math.PI * 0.5), b = Math.sin(this.ph + q.phase * Math.PI);
      const xl = iL[i], xr = iR[i]; let yl, yr;
      if (q.mode === 0) { const pan = a * q.depth; yl = (xl + xr) * 0.5 * Math.sqrt(0.5 * (1 - pan)) * 1.414; yr = (xl + xr) * 0.5 * Math.sqrt(0.5 * (1 + pan)) * 1.414; yl = xl * (1 - Math.max(0, pan)) * 0.5 + yl * 0.5; yr = xr * (1 + Math.min(0, pan)) * 0.5 + yr * 0.5; }
      else if (q.mode === 1) { const mid = (xl + xr) * 0.5, side = (xl - xr) * 0.5 * (1 + a * q.depth * 2); yl = mid + side; yr = mid - side; }
      else { this.dl[0].write(xl); this.dl[1].write(xr); const d1 = 220 + a * q.depth * 180, d2 = 220 + b * q.depth * 180; yl = xl * 0.5 + this.dl[0].readHermite(d1) * 0.7; yr = xr * 0.5 + this.dl[1].readHermite(d2) * 0.7; }
      oL[i] = xl + (yl - xl) * q.mix; oR[i] = xr + (yr - xr) * q.mix;
    }
  }
  clear() { this.dl[0].reset(); this.dl[1].reset(); }
}
TM.stereomod = mk('stereomod', 'Modulation stéréo', 'modulation', [P('rate', 'Vitesse', 0.05, 12, 0.6, { curve: 'exp', unit: 'Hz' }), P('depth', 'Profondeur', 0, 1, 0.7), PCHOICE('mode', 'Mode', ['Auto-pan', 'Largeur', 'Chorus Haas'], 1), P('phase', 'Déphasage G/D', 0, 1, 1), P('mix', 'Dry / Wet', 0, 1, 1)],
  (d, sr, s) => new StereoMod(d, sr, s), (t) => ({ depth: lerp(0.4, 1, t), rate: lerp(0.3, 5, t) }));

export const TIME_FX = TM;
