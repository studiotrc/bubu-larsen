// Distorsions, saturations et dégradations : chaque effet agit réellement sur le signal ; chaque paramètre déclaré change le son
// (vérifié par tests/unit/noise-fx-dist.test.mjs). Famille 'fuzz' (distorsion) et 'degrade' (dégradation).
import { P, PCHOICE, lerp, clamp, TAU, rng, gauss, Biquad, DCBlock, OnePole, DelayLine } from './core.js';
import { FXNode, Oversampler2, Env, dbg, mixd } from './node.js';

// ================= non-linéarités =================
const tanh = Math.tanh;
const fold = (x, thr) => { // repli de l'onde : réfléchit au-delà de ±thr (triangle)
  const t = Math.max(0.02, thr); let y = x / t;
  y = ((y + 1) % 4 + 4) % 4; y = y < 2 ? y - 1 : 3 - y;
  return y * t;
};
/** Fonctions de transfert (entrée déjà multipliée par le drive et décalée du biais de symétrie). `s` = état par canal. */
const SHAPE = {
  hardclip: (x, c) => (x > c.thr ? c.thr : x < -c.thr ? -c.thr : x) / c.thr,
  softclip: (x, c) => { const a = tanh(x), b = x / (1 + Math.abs(x)); return a + (b - a) * c.knee; },
  waveshaper: (x, c) => { const t = tanh(x); const x2 = t * t, x3 = t * x2; return (1 - c.shape) * (t * 1.15 - 0.15 * x3) + c.shape * (2 * x2 - 1 + 0.5 * (4 * x3 - 3 * t)) * 0.8; },
  saturation: (x, c, s) => { s.env += (Math.abs(x) - s.env) * 0.0015; const g = 1 / (1 + c.sag * s.env * 1.5); return tanh(x * g * 0.85 + 0.12) - tanh(0.12); },
  fuzz: (x, c, s) => { const y1 = tanh(x * 1.1); const gate = c.gate > 0 ? Math.min(1, Math.abs(y1) / (0.05 + c.gate * 0.5)) : 1; const o = c.octave * (Math.abs(y1) - 0.5); return tanh((y1 * gate + o) * 2.0); },
  overdrive: (x, c) => { const y = x / (1 + Math.abs(x * 0.9)); return y * (1 - 0.25 * c.mid) + 0.0 ; },
  heavy: (x, c, s) => { let y = tanh(x * 1.5); s.hp += (y - s.hp) * c.tightK; y -= s.hp; y = tanh(y * 3.0); s.hp2 += (y - s.hp2) * c.tightK; y -= s.hp2; return tanh(y * 4.0); },
  asym: (x, c) => (x >= 0 ? tanh(x) : tanh(x * c.k) / c.k),
  foldback: (x, c) => fold(x, c.thr) * 1.0,
};

// ================= effet de distorsion générique =================
const COMMON = (drive = 14) => [
  P('drive', 'Drive', 0, 48, drive, { unit: 'dB' }),
  P('symmetry', 'Symétrie', -1, 1, 0),
  P('tone', 'Tonalité', 500, 18000, 9000, { curve: 'exp', unit: 'Hz' }),
  P('level', 'Niveau de sortie', -24, 12, -6, { unit: 'dB' }),
  P('mix', 'Dry / Wet', 0, 1, 1),
];
const EXTRA = {
  hardclip: [P('threshold', 'Seuil d’écrêtage', 0.05, 1, 0.5)],
  softclip: [P('knee', 'Genou (tanh → rationnel)', 0, 1, 0.3)],
  waveshaper: [P('shape', 'Harmoniques paires ↔ impaires', 0, 1, 0.4)],
  saturation: [P('sag', 'Compression analogique', 0, 1, 0.5)],
  fuzz: [P('gate', 'Crachement (gate)', 0, 1, 0.2), P('octave', 'Octave (redressement)', 0, 1, 0.2)],
  overdrive: [P('mid', 'Bosse médiums', 0, 1, 0.5)],
  heavy: [P('tight', 'Serrage des graves', 40, 700, 140, { curve: 'exp', unit: 'Hz' })],
  asym: [],
  foldback: [P('fold', 'Seuil de repli', 0.05, 1, 0.35)],
};
const NAMES = { hardclip: 'Hard Clipping', softclip: 'Soft Clipping', waveshaper: 'Waveshaping', saturation: 'Saturation analogique', fuzz: 'Fuzz', overdrive: 'Overdrive', heavy: 'Heavy Distortion', asym: 'Distorsion asymétrique', foldback: 'Foldback' };
const DRIVE0 = { hardclip: 16, softclip: 14, waveshaper: 12, saturation: 12, fuzz: 18, overdrive: 12, heavy: 20, asym: 16, foldback: 14 };
const OVERSAMPLE = new Set(['hardclip', 'fuzz', 'heavy', 'foldback', 'asym', 'waveshaper']);

class ShapeFX extends FXNode {
  constructor(def, sr, seed, kind) {
    super(def, sr, seed); this.kind = kind; this.fn = SHAPE[kind]; this.os = [new Oversampler2(), new Oversampler2()];
    this.st = [{ env: 0, hp: 0, hp2: 0 }, { env: 0, hp: 0, hp2: 0 }]; this.dc = [new DCBlock(sr), new DCBlock(sr)]; this.lp = [new Biquad(), new Biquad()];
    this.c = { thr: 0.5, knee: 0.3, shape: 0.4, sag: 0.5, gate: 0.2, octave: 0.2, mid: 0.5, k: 0.5, tightK: 0.02 }; this.tmp = [0, 0]; this.os_ = OVERSAMPLE.has(kind);
    this.pre = [new Biquad(), new Biquad()]; this.dry = [new DelayLine(64), new DelayLine(64)];
  }
  ctl(q) {
    const c = this.c, k = this.kind;
    c.thr = q.threshold ?? c.thr; c.knee = q.knee ?? c.knee; c.shape = q.shape ?? c.shape; c.sag = q.sag ?? c.sag; c.gate = q.gate ?? c.gate; c.octave = q.octave ?? c.octave; c.mid = q.mid ?? c.mid;
    if (k === 'asym') c.k = 1 - 0.85 * Math.abs(q.symmetry) ; // la symétrie règle ici l'écart entre demi-ondes
    if (k === 'foldback') c.thr = q.fold;
    if (k === 'heavy') c.tightK = 1 - Math.exp(-TAU * q.tight / (this.sr * (this.os_ ? 2 : 1)));
    this.g = dbg(q.drive) * (k === 'hardclip' ? 1 : 1); this.out = dbg(q.level);
    const sr2 = this.sr * (this.os_ ? 2 : 1);
    for (let ch = 0; ch < 2; ch++) { this.lp[ch].set('lp', Math.min(q.tone, sr2 * 0.45), 0.707, 0, this.sr); if (k === 'overdrive') this.pre[ch].set('peak', 720, 0.9, 7 * c.mid, this.sr); }
    this.bias = k === 'asym' ? (q.symmetry > 0 ? 0.25 : -0.25) * Math.abs(q.symmetry) : q.symmetry * 0.6;
  }
  run(iL, iR, oL, oR, o, m, q) {
    const fn = this.fn, c = this.c, g = this.g, out = this.out, mix = q.mix, bias = this.bias, t = this.tmp;
    for (let ch = 0; ch < 2; ch++) {
      const inb = ch ? iR : iL, ob = ch ? oR : oL, st = this.st[ch], os = this.os[ch], dc = this.dc[ch], lp = this.lp[ch], pre = this.pre[ch];
      for (let i = o; i < o + m; i++) {
        const x = inb[i]; let xd = x;
        if (this.kind === 'overdrive') xd = pre.process(x);
        let y;
        if (this.os_) { os.up(xd, t); const a = fn(t[0] * g + bias, c, st), b = fn(t[1] * g + bias, c, st); y = os.down(a, b); }
        else y = fn(xd * g + bias, c, st);
        y = dc.process(y); y = lp.process(y) * out;
        ob[i] = x + (y - x) * mix;
      }
    }
  }
  clear() { for (let ch = 0; ch < 2; ch++) { this.os[ch].reset(); this.dc[ch].reset(); this.lp[ch].reset(); this.pre[ch].reset(); Object.assign(this.st[ch], { env: 0, hp: 0, hp2: 0 }); } }
  viz() { return { curve: Array.from({ length: 65 }, (_, i) => { const x = (i / 32 - 1); return SHAPE[this.kind](x * this.g * 0.25 + this.bias, this.c, { env: 0, hp: 0, hp2: 0 }); }) }; }
}
const DIST = {};
for (const kind of Object.keys(SHAPE)) {
  const params = [...COMMON(DRIVE0[kind]), ...EXTRA[kind]];
  const def = { id: kind, label: NAMES[kind], family: 'fuzz', params, create: (sr, seed) => new ShapeFX(def, sr, seed, kind) };
  def.intensity = (t) => ({ drive: lerp(4, 40, t), mix: lerp(0.45, 1, Math.min(1, t * 1.6)), level: -6 - 6 * t });
  DIST[kind] = def;
}

// ================= dégradations =================
const mk = (id, label, params, create, intensity, family = 'degrade') => { const def = { id, label, family, params, intensity }; def.create = (sr, seed) => create(def, sr, seed); return def; };
const DEG = {};

// Bitcrusher : quantification à n bits + dither
class Bitcrusher extends FXNode {
  constructor(def, sr, seed) { super(def, sr, seed); this.l = [0, 0]; }
  run(iL, iR, oL, oR, o, m, q) {
    const step = 2 ** (1 - q.bits), dith = q.dither * step, lv = dbg(q.level), r = this.r;
    for (let i = o; i < o + m; i++) {
      for (let ch = 0; ch < 2; ch++) {
        const x = (ch ? iR : iL)[i], d = (r() - r()) * dith;
        const y = (Math.round((x + d) / step) * step) * lv;
        (ch ? oR : oL)[i] = x + (y - x) * q.mix;
      }
    }
  }
}
DEG.bitcrusher = mk('bitcrusher', 'Bitcrusher', [P('bits', 'Résolution', 1.5, 16, 6, { unit: 'bits' }), P('dither', 'Dither', 0, 1, 0.1), P('level', 'Niveau', -12, 12, 0, { unit: 'dB' }), P('mix', 'Dry / Wet', 0, 1, 1)],
  (d, sr, s) => new Bitcrusher(d, sr, s), (t) => ({ bits: lerp(10, 2.5, t), mix: lerp(0.5, 1, t) }));

// Réduction de fréquence d'échantillonnage (échantillonneur-bloqueur, repliement volontaire)
class SRReduce extends FXNode {
  constructor(def, sr, seed) { super(def, sr, seed); this.ph = 0; this.h = [0, 0]; this.prev = [0, 0]; }
  run(iL, iR, oL, oR, o, m, q) {
    const inc = Math.min(1, q.rate / this.sr);
    for (let i = o; i < o + m; i++) {
      this.ph += inc;
      const hold = this.ph >= 1; if (hold) this.ph -= 1;
      for (let ch = 0; ch < 2; ch++) {
        const x = (ch ? iR : iL)[i];
        if (hold) { this.prev[ch] = this.h[ch]; this.h[ch] = x; }
        const y = this.h[ch] + (q.smooth > 0 ? (this.prev[ch] - this.h[ch]) * q.smooth * (1 - this.ph) : 0);
        (ch ? oR : oL)[i] = x + (y - x) * q.mix;
      }
    }
  }
  clear() { this.ph = 0; this.h = [0, 0]; this.prev = [0, 0]; }
}
DEG.samplerate = mk('samplerate', 'Réduction d’échantillonnage', [P('rate', 'Fréquence', 400, 24000, 4000, { curve: 'exp', unit: 'Hz' }), P('smooth', 'Adoucissement', 0, 1, 0), P('mix', 'Dry / Wet', 0, 1, 1)],
  (d, sr, s) => new SRReduce(d, sr, s), (t) => ({ rate: 24000 * (500 / 24000) ** t, mix: lerp(0.5, 1, t) }));

// Saturation de bande : pré-accentuation, saturation douce, désaccentuation, bosse de têtes, souffle
class Tape extends FXNode {
  constructor(def, sr, seed) { super(def, sr, seed); this.pre = [new Biquad(), new Biquad()]; this.de = [new Biquad(), new Biquad()]; this.bump = [new Biquad(), new Biquad()]; this.dc = [new DCBlock(sr), new DCBlock(sr)]; this.hs = [new OnePole(sr, 9000), new OnePole(sr, 9000)]; }
  ctl(q) { for (let c = 0; c < 2; c++) { this.pre[c].set('highshelf', 3000, 0.7, 9, this.sr); this.de[c].set('highshelf', 3000, 0.7, -9 - 8 * q.warmth, this.sr); this.bump[c].set('lowshelf', 90, 0.8, 4 * q.warmth, this.sr); this.hs[c].setHz(14000 - 11000 * q.warmth); } }
  run(iL, iR, oL, oR, o, m, q) {
    const g = dbg(q.drive), hiss = q.hiss * 0.02, r = this.r;
    for (let ch = 0; ch < 2; ch++) {
      const ib = ch ? iR : iL, ob = ch ? oR : oL;
      for (let i = o; i < o + m; i++) {
        const x = ib[i]; let y = this.pre[ch].process(x) * g;
        y = tanh(y + 0.08) - tanh(0.08); y = this.de[ch].process(y); y = this.bump[ch].process(y);
        y = this.dc[ch].process(y); y = this.hs[ch].process(y) + (r() * 2 - 1) * hiss;
        ob[i] = x + (y - x) * q.mix;
      }
    }
  }
  clear() { for (let c = 0; c < 2; c++) { this.pre[c].reset(); this.de[c].reset(); this.bump[c].reset(); this.dc[c].reset(); this.hs[c].reset(); } }
}
DEG.tape = mk('tape', 'Saturation de bande', [P('drive', 'Drive', 0, 30, 8, { unit: 'dB' }), P('warmth', 'Chaleur', 0, 1, 0.5), P('hiss', 'Souffle', 0, 1, 0.1), P('mix', 'Dry / Wet', 0, 1, 1)],
  (d, sr, s) => new Tape(d, sr, s), (t) => ({ drive: lerp(3, 24, t), warmth: lerp(0.3, 0.9, t), mix: lerp(0.5, 1, t) }));

// Wow & Flutter : ligne à retard modulée (pitch qui vacille)
class WowFlutter extends FXNode {
  constructor(def, sr, seed) { super(def, sr, seed); this.dl = [new DelayLine(sr * 0.06), new DelayLine(sr * 0.06)]; this.ph1 = 0; this.ph2 = 0; this.rw = 0; this.rwT = 0; this.cnt = 0; }
  run(iL, iR, oL, oR, o, m, q) {
    const sr = this.sr;
    for (let i = o; i < o + m; i++) {
      if (--this.cnt <= 0) { this.cnt = Math.round(sr * 0.05); this.rwT = gauss(this.r) * 0.5; }
      this.rw += (this.rwT - this.rw) * 0.0006;
      this.ph1 += TAU * q.rate / sr; this.ph2 += TAU * q.rate * 7.3 / sr;
      const mod = Math.sin(this.ph1) * q.wow + Math.sin(this.ph2) * q.flutter * 0.35 + this.rw * q.drift;
      const d = 6 + (1 + clamp(mod, -1.5, 1.5)) * q.depth * sr * 0.0004 * 10;
      for (let ch = 0; ch < 2; ch++) {
        const x = (ch ? iR : iL)[i]; this.dl[ch].write(x);
        const y = this.dl[ch].readHermite(Math.max(2, d));
        (ch ? oR : oL)[i] = x + (y - x) * q.mix;
      }
    }
  }
  clear() { this.dl[0].reset(); this.dl[1].reset(); }
}
DEG.wowflutter = mk('wowflutter', 'Wow & Flutter', [P('rate', 'Vitesse', 0.2, 6, 1.1, { curve: 'exp', unit: 'Hz' }), P('depth', 'Profondeur', 0, 1, 0.5), P('wow', 'Wow (lent)', 0, 1, 0.7), P('flutter', 'Flutter (rapide)', 0, 1, 0.4), P('drift', 'Dérive irrégulière', 0, 1, 0.3), P('mix', 'Dry / Wet', 0, 1, 1)],
  (d, sr, s) => new WowFlutter(d, sr, s), (t) => ({ depth: lerp(0.15, 1, t), drift: t, mix: 1 }));

// Dropouts : coupures aléatoires d'oxyde (gain qui tombe, filtre qui s'assombrit)
class Dropouts extends FXNode {
  constructor(def, sr, seed) { super(def, sr, seed); this.g = 1; this.gT = 1; this.left = 0; this.lp = [0, 0]; }
  run(iL, iR, oL, oR, o, m, q) {
    const sr = this.sr, pEvt = q.rate / sr;
    for (let i = o; i < o + m; i++) {
      if (this.left <= 0 && this.r() < pEvt) { this.left = Math.round(q.length * 0.001 * sr * (0.4 + this.r() * 1.2)); this.gT = 1 - q.depth; }
      if (this.left > 0) this.left--; else this.gT = 1;
      this.g += (this.gT - this.g) * 0.004;
      const dark = 1 - this.g; const a = 0.9 - dark * 0.88;
      for (let ch = 0; ch < 2; ch++) {
        const x = (ch ? iR : iL)[i]; this.lp[ch] += (x - this.lp[ch]) * Math.max(0.02, a);
        (ch ? oR : oL)[i] = (dark > 0.01 ? this.lp[ch] : x) * this.g;
      }
    }
  }
  clear() { this.g = this.gT = 1; this.left = 0; this.lp = [0, 0]; }
}
DEG.dropouts = mk('dropouts', 'Dropouts', [P('rate', 'Fréquence', 0.2, 30, 4, { curve: 'exp', unit: '/s' }), P('length', 'Durée', 5, 400, 70, { curve: 'exp', unit: 'ms' }), P('depth', 'Profondeur', 0, 1, 0.8)],
  (d, sr, s) => new Dropouts(d, sr, s), (t) => ({ rate: 0.6 * 30 ** t * 2, depth: lerp(0.5, 1, t), length: lerp(30, 200, t) }));

// Crackle : craquements de vinyle (poussière + claquements)
class Crackle extends FXNode {
  constructor(def, sr, seed) { super(def, sr, seed); this.hp = [new OnePole(sr, 2000), new OnePole(sr, 2000)]; this.ring = [0, 0]; }
  run(iL, iR, oL, oR, o, m, q) {
    const sr = this.sr, pd = q.density / sr, pp = pd * 0.02 * q.pop, lv = dbg(q.level);
    for (let i = o; i < o + m; i++) {
      let imp = 0; const r = this.r;
      if (r() < pd) imp = (r() * 2 - 1) * 0.35; if (r() < pp) imp = (r() < 0.5 ? -1 : 1) * (0.5 + r() * 0.5);
      for (let ch = 0; ch < 2; ch++) {
        const x = (ch ? iR : iL)[i]; const v = imp * (ch ? 0.8 + 0.2 * r() : 1);
        this.ring[ch] += (v - this.ring[ch]) * 0.6; const y = this.ring[ch] - this.hp[ch].process(this.ring[ch]) * 0.0;
        (ch ? oR : oL)[i] = x + y * lv * 3;
      }
    }
  }
  clear() { this.ring = [0, 0]; }
}
DEG.crackle = mk('crackle', 'Crackle', [P('density', 'Densité', 2, 4000, 120, { curve: 'exp', unit: '/s' }), P('pop', 'Claquements', 0, 1, 0.3), P('level', 'Niveau', -40, 0, -14, { unit: 'dB' })],
  (d, sr, s) => new Crackle(d, sr, s), (t) => ({ density: 20 * 200 ** t, level: lerp(-24, -6, t), pop: t }));

// Static : parasites radio (bruit filtré modulé en amplitude, dérive de fréquence)
class StaticFX extends FXNode {
  constructor(def, sr, seed) { super(def, sr, seed); this.bp = [new Biquad(), new Biquad()]; this.am = 0; this.amT = 0; this.cnt = 0; this.dr = 0; }
  ctl(q) { for (const f of this.bp) f.set('bp', q.band * (1 + this.dr * 0.15), 0.9, 0, this.sr); }
  run(iL, iR, oL, oR, o, m, q) {
    const r = this.r, lv = q.amount * 0.5;
    for (let i = o; i < o + m; i++) {
      if (--this.cnt <= 0) { this.cnt = Math.round(this.sr * (0.004 + 0.05 * (1 - q.crackle))); this.amT = r() < 0.5 + q.crackle * 0.4 ? r() ** 2 * 2 : 0.1; this.dr = (r() - 0.5) * 2 * q.drift; }
      this.am += (this.amT - this.am) * 0.01;
      for (let ch = 0; ch < 2; ch++) {
        const x = (ch ? iR : iL)[i], n = this.bp[ch].process((r() * 2 - 1)) * 3 * this.am * lv;
        (ch ? oR : oL)[i] = x * (1 - 0.3 * q.amount) + n;
      }
    }
  }
  clear() { for (const f of this.bp) f.reset(); this.am = 0; }
}
DEG.staticfx = mk('staticfx', 'Static (parasites)', [P('amount', 'Quantité', 0, 1, 0.5), P('band', 'Bande radio', 300, 8000, 2500, { curve: 'exp', unit: 'Hz' }), P('crackle', 'Irrégularité', 0, 1, 0.5), P('drift', 'Dérive de fréquence', 0, 1, 0.3)],
  (d, sr, s) => new StaticFX(d, sr, s), (t) => ({ amount: lerp(0.2, 1, t), crackle: t }));

// Lo-fi : bande étroite (téléphone / radio cassée), léger bitcrush, vacillement
class LoFi extends FXNode {
  constructor(def, sr, seed) { super(def, sr, seed); this.hp = [new Biquad(), new Biquad()]; this.lp = [new Biquad(), new Biquad()]; this.dl = [new DelayLine(2400), new DelayLine(2400)]; this.ph = 0; }
  ctl(q) { const lo = 80 + 700 * q.band, hi = 9000 - 7500 * q.band; for (let c = 0; c < 2; c++) { this.hp[c].set('hp', lo, 0.8, 0, this.sr); this.lp[c].set('lp', hi, 0.9, 0, this.sr); } }
  run(iL, iR, oL, oR, o, m, q) {
    const step = 2 ** (1 - (16 - 10 * q.grit));
    for (let i = o; i < o + m; i++) {
      this.ph += TAU * 0.8 / this.sr; const d = 40 + Math.sin(this.ph) * q.wobble * 30;
      for (let ch = 0; ch < 2; ch++) {
        const x = (ch ? iR : iL)[i]; this.dl[ch].write(x);
        let y = this.dl[ch].readHermite(Math.max(2, d)); y = this.lp[ch].process(this.hp[ch].process(y)); y = Math.round(y / step) * step * (1 + 0.3 * q.band);
        (ch ? oR : oL)[i] = y;
      }
    }
  }
  clear() { for (let c = 0; c < 2; c++) { this.hp[c].reset(); this.lp[c].reset(); this.dl[c].reset(); } }
}
DEG.lofi = mk('lofi', 'Lo-fi', [P('band', 'Bande étroite', 0, 1, 0.5), P('grit', 'Grain numérique', 0, 1, 0.4), P('wobble', 'Vacillement', 0, 1, 0.3)],
  (d, sr, s) => new LoFi(d, sr, s), (t) => ({ band: lerp(0.2, 1, t), grit: t, wobble: t * 0.8 }));

// Glitch : tranches du signal répétées, inversées ou gelées au hasard
class Glitch extends FXNode {
  constructor(def, sr, seed) { super(def, sr, seed); this.n = Math.round(sr * 0.5); this.buf = [new Float32Array(this.n), new Float32Array(this.n)]; this.w = 0; this.mode = 0; this.pos = 0; this.len = 0; this.start = 0; this.left = 0; this.nextEvt = 0; this.fade = 0; }
  run(iL, iR, oL, oR, o, m, q) {
    const sr = this.sr, r = this.r;
    for (let i = o; i < o + m; i++) {
      for (let ch = 0; ch < 2; ch++) this.buf[ch][this.w] = (ch ? iR : iL)[i];
      if (this.left <= 0) {
        if (--this.nextEvt <= 0) {
          this.nextEvt = Math.round(sr / q.rate * (0.5 + r()));
          if (r() < q.chance) { this.len = Math.max(64, Math.round(q.size * 0.001 * sr * (0.5 + r()))); this.left = this.len * (1 + Math.floor(r() * 4)); this.start = (this.w - this.len + this.n) % this.n; this.mode = r() < q.reverse ? 1 : 0; this.pos = 0; }
        }
      }
      let wet = false, vL = 0, vR = 0;
      if (this.left > 0) {
        const p = this.mode ? this.len - 1 - (this.pos % this.len) : this.pos % this.len;
        const idx = (this.start + p) % this.n; const e = Math.min(1, (this.pos % this.len) / 48, (this.len - (this.pos % this.len)) / 48);
        vL = this.buf[0][idx] * Math.max(0, e); vR = this.buf[1][idx] * Math.max(0, e); this.pos++; this.left--; wet = true;
      }
      oL[i] = wet ? vL : iL[i]; oR[i] = wet ? vR : iR[i];
      this.w = (this.w + 1) % this.n;
    }
  }
  clear() { this.buf[0].fill(0); this.buf[1].fill(0); this.left = 0; this.nextEvt = 0; }
}
DEG.glitch = mk('glitch', 'Glitch', [P('rate', 'Fréquence', 0.5, 16, 3, { curve: 'exp', unit: '/s' }), P('size', 'Taille de tranche', 10, 300, 70, { curve: 'exp', unit: 'ms' }), P('chance', 'Probabilité', 0, 1, 0.8), P('reverse', 'Inversion', 0, 1, 0.3)],
  (d, sr, s) => new Glitch(d, sr, s), (t) => ({ rate: lerp(1, 10, t), chance: lerp(0.5, 1, t), size: lerp(160, 25, t) }));

// Artefacts numériques : bits corrompus, horloge instable, blocs répétés
class Digital extends FXNode {
  constructor(def, sr, seed) { super(def, sr, seed); this.h = [0, 0]; this.cnt = 0; }
  run(iL, iR, oL, oR, o, m, q) {
    const r = this.r, p = q.corrupt * q.corrupt * 0.05, nb = 3 + Math.round(q.severity * 12);
    for (let i = o; i < o + m; i++) {
      if (--this.cnt <= 0) { this.cnt = 1 + Math.round(q.clock * 14 * r()); for (let ch = 0; ch < 2; ch++) this.h[ch] = (ch ? iR : iL)[i]; }
      for (let ch = 0; ch < 2; ch++) {
        let v = Math.round(clamp(this.h[ch], -1, 1) * 32767);
        if (r() < p) { const bit = 15 - Math.floor(r() * (nb)); v = (v ^ (1 << clamp(bit, 0, 15))) | 0; }
        (ch ? oR : oL)[i] = clamp(v / 32768, -1, 1);
      }
    }
  }
  clear() { this.h = [0, 0]; this.cnt = 0; }
}
DEG.digital = mk('digital', 'Artefacts numériques', [P('corrupt', 'Corruption', 0, 1, 0.4), P('severity', 'Gravité (bits touchés)', 0, 1, 0.5), P('clock', 'Instabilité d’horloge', 0, 1, 0.3)],
  (d, sr, s) => new Digital(d, sr, s), (t) => ({ corrupt: lerp(0.2, 1, t), severity: t, clock: t * 0.7 }));

// Injection de bruit : souffle ajouté, coloré, éventuellement suiveur d'enveloppe
class NoiseInject extends FXNode {
  constructor(def, sr, seed) { super(def, sr, seed); this.env = new Env(sr, 0.003, 0.15); this.b0 = 0; this.b1 = 0; this.b2 = 0; this.br = 0; }
  run(iL, iR, oL, oR, o, m, q) {
    const r = this.r, lv = dbg(q.level);
    for (let i = o; i < o + m; i++) {
      const w = r() * 2 - 1;
      this.b0 = 0.99765 * this.b0 + w * 0.099046; this.b1 = 0.963 * this.b1 + w * 0.2965164; this.b2 = 0.57 * this.b2 + w * 1.0526913;
      const pink = (this.b0 + this.b1 + this.b2 + w * 0.1848) * 0.25; this.br = (this.br + w * 0.02) / 1.02;
      const n = q.color < 0.5 ? w + (pink - w) * (q.color * 2) : pink + (this.br * 3.5 - pink) * ((q.color - 0.5) * 2);
      const e = Math.min(1, this.env.process((iL[i] + iR[i]) * 0.5) * 2.2), g = 1 - q.follow + q.follow * e;
      const nz = n * lv * g;
      oL[i] = iL[i] + nz; oR[i] = iR[i] + nz * (0.8 + 0.2 * r());
    }
  }
  clear() { this.b0 = this.b1 = this.b2 = this.br = 0; this.env.reset(); }
}
DEG.noiseinject = mk('noiseinject', 'Injection de bruit', [P('level', 'Niveau', -60, 0, -22, { unit: 'dB' }), P('color', 'Couleur (blanc → rose → brun)', 0, 1, 0.3), P('follow', 'Suit le jeu', 0, 1, 0.3)],
  (d, sr, s) => new NoiseInject(d, sr, s), (t) => ({ level: lerp(-40, -10, t), follow: lerp(0.2, 0.9, 1 - t) }));

export const DIST_FX = DIST;
export const DEGRADE_FX = DEG;
export { ShapeFX, SHAPE };
