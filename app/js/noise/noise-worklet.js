// GÉNÉRÉ par scripts/build-worklet.mjs — ne pas modifier. Moteur du Noise Generator (BUBU LARSEN) pour AudioWorklet.
'use strict';
const __m = {};

// ---- core.js ----
__m['core.js'] = (() => {
// Noyau commun du moteur de sound design de BUBU LARSEN : utilitaires DSP purs, SANS dépendance ni accès au DOM / à Web Audio.
// Tout ce qui est dans app/js/noise/ s'exécute à l'identique dans Node (tests, rendu hors ligne) et dans l'AudioWorklet (temps réel).
// Contrat complet : docs/ENGINE-CONTRACT.md

const TAU = Math.PI * 2;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const dbToLin = (db) => 10 ** (db / 20);
const linToDb = (x) => 20 * Math.log10(Math.max(1e-9, x));
const midiToHz = (m) => 440 * 2 ** ((m - 69) / 12);
const hzToMidi = (f) => 69 + 12 * Math.log2(f / 440);
const lerp = (a, b, t) => a + (b - a) * t;
/** Remplace NaN / ±Infinity par 0 et borne à ±lim : dernier rempart avant la sortie d'un module. */
const safe = (x, lim = 16) => (x !== x ? 0 : x > lim ? lim : x < -lim ? -lim : x);

/** PRNG déterministe (xorshift32) → () => [0,1). La graine fait foi : même graine, même son. */
function rng(seed = 1) {
  let s = (seed >>> 0) || 0x9e3779b9;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
/** Bruit gaussien approché (somme de 4 uniformes, centré, écart-type ≈ 0,58 → ramené à ≈ 1). */
const gauss = (r) => (r() + r() + r() + r() - 2) * 1.732;

/** Lissage exponentiel d'un paramètre : aucun saut brutal (pas de « zipper noise », pas de clic). */
class Smooth {
  constructor(v = 0, sr = 48000, ms = 12) { this.v = v; this.t = v; this.setTime(ms, sr); }
  setTime(ms, sr) { this.a = 1 - Math.exp(-1 / Math.max(1, (ms * 0.001) * sr)); }
  set(t) { this.t = t; }
  snap(v) { this.v = this.t = v; }
  next() { this.v += (this.t - this.v) * this.a; return this.v; }
}

/** Filtre biquad (Direct Form II transposée), coefficients RBJ. Types : lp hp bp notch peak lowshelf highshelf allpass. */
class Biquad {
  constructor() { this.b0 = 1; this.b1 = 0; this.b2 = 0; this.a1 = 0; this.a2 = 0; this.z1 = 0; this.z2 = 0; }
  set(type, f, q = 0.707, gainDb = 0, sr = 48000) {
    f = clamp(f, 10, sr * 0.49); q = Math.max(0.05, q);
    const w = TAU * f / sr, cw = Math.cos(w), sw = Math.sin(w), al = sw / (2 * q), A = 10 ** (gainDb / 40);
    let b0, b1, b2, a0, a1, a2;
    switch (type) {
      case 'hp': b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; break;
      case 'bp': b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; break;
      case 'notch': b0 = 1; b1 = -2 * cw; b2 = 1; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; break;
      case 'peak': b0 = 1 + al * A; b1 = -2 * cw; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cw; a2 = 1 - al / A; break;
      case 'lowshelf': { const s = 2 * Math.sqrt(A) * al; b0 = A * ((A + 1) - (A - 1) * cw + s); b1 = 2 * A * ((A - 1) - (A + 1) * cw); b2 = A * ((A + 1) - (A - 1) * cw - s); a0 = (A + 1) + (A - 1) * cw + s; a1 = -2 * ((A - 1) + (A + 1) * cw); a2 = (A + 1) + (A - 1) * cw - s; break; }
      case 'highshelf': { const s = 2 * Math.sqrt(A) * al; b0 = A * ((A + 1) + (A - 1) * cw + s); b1 = -2 * A * ((A - 1) + (A + 1) * cw); b2 = A * ((A + 1) + (A - 1) * cw - s); a0 = (A + 1) - (A - 1) * cw + s; a1 = 2 * ((A - 1) - (A + 1) * cw); a2 = (A + 1) - (A - 1) * cw - s; break; }
      case 'allpass': b0 = 1 - al; b1 = -2 * cw; b2 = 1 + al; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; break;
      default: b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; // lp
    }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0;
    return this;
  }
  process(x) {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
  reset() { this.z1 = this.z2 = 0; }
}

/** Passe-bas du premier ordre. */
class OnePole {
  constructor(sr = 48000, hz = 1000) { this.sr = sr; this.y = 0; this.setHz(hz); }
  setHz(hz) { this.a = 1 - Math.exp(-TAU * clamp(hz, 1, this.sr * 0.49) / this.sr); }
  process(x) { this.y += (x - this.y) * this.a; return this.y; }
  reset() { this.y = 0; }
}

/** Bloqueur de composante continue (≈ 10 Hz) : indispensable après toute distorsion asymétrique ou boucle de réinjection. */
class DCBlock {
  constructor(sr = 48000, hz = 10) { this.r = 1 - TAU * hz / sr; this.x1 = 0; this.y1 = 0; }
  process(x) { const y = x - this.x1 + this.r * this.y1; this.x1 = x; this.y1 = y; return y; }
  reset() { this.x1 = this.y1 = 0; }
}

/** Ligne à retard circulaire, lecture fractionnaire (interpolation linéaire ou Hermite). */
class DelayLine {
  constructor(maxSamples) { this.n = Math.max(4, Math.ceil(maxSamples) + 4); this.buf = new Float32Array(this.n); this.w = 0; }
  write(x) { this.buf[this.w] = x; this.w = (this.w + 1) % this.n; }
  /** d = retard en échantillons (≥ 1, ≤ maxSamples), 1 = l'échantillon précédent. */
  read(d) {
    const n = this.n, p = this.w - d; const i = Math.floor(p), f = p - i;
    const b = this.buf; const i0 = ((i % n) + n) % n, i1 = (i0 + 1) % n;
    return b[i0] + (b[i1] - b[i0]) * f;
  }
  readHermite(d) {
    const n = this.n, p = this.w - d; const i = Math.floor(p), f = p - i, b = this.buf;
    const im = (((i - 1) % n) + n) % n, i0 = (im + 1) % n, i1 = (i0 + 1) % n, i2 = (i1 + 1) % n;
    const c0 = b[i0], c1 = 0.5 * (b[i1] - b[im]), c2 = b[im] - 2.5 * b[i0] + 2 * b[i1] - 0.5 * b[i2], c3 = 0.5 * (b[i2] - b[im]) + 1.5 * (b[i0] - b[i1]);
    return ((c3 * f + c2) * f + c1) * f + c0;
  }
  reset() { this.buf.fill(0); this.w = 0; }
}

// ---------- paramètres ----------
/**
 * Définition d'un paramètre. curve : 'lin' | 'exp' (min > 0) | 'int' | 'choice' (choices: [...], valeur = index) | 'bool' (0/1).
 * Chaque paramètre déclaré DOIT agir sur le son : un test automatique (tests/unit/helpers/dsp.mjs) rend le module avec
 * min puis max et échoue si la sortie ne change pas. L'interface est générée à partir de ces définitions.
 */
const P = (id, label, min, max, def, o = {}) => ({ id, label, min, max, def, curve: 'lin', unit: '', ...o });
const PCHOICE = (id, label, choices, def = 0, o = {}) => ({ id, label, min: 0, max: choices.length - 1, def, curve: 'choice', choices, unit: '', ...o });
const PBOOL = (id, label, def = 0, o = {}) => ({ id, label, min: 0, max: 1, def, curve: 'bool', unit: '', ...o });

/** valeur → position normalisée 0..1 (pour les curseurs, les macros, la modulation) */
function toNorm(d, v) {
  v = clamp(v, d.min, d.max);
  if (d.max === d.min) return 0;
  if (d.curve === 'exp') return Math.log(v / d.min) / Math.log(d.max / d.min);
  return (v - d.min) / (d.max - d.min);
}
/** position normalisée 0..1 → valeur (arrondie pour int / choice / bool) */
function fromNorm(d, t) {
  t = clamp(t, 0, 1);
  let v = d.curve === 'exp' ? d.min * (d.max / d.min) ** t : d.min + (d.max - d.min) * t;
  if (d.curve === 'int' || d.curve === 'choice' || d.curve === 'bool') v = Math.round(v);
  return v;
}
const defaults = (defs) => Object.fromEntries(defs.map((d) => [d.id, d.def]));
/** Valeur sûre pour un paramètre : bornée, entière si besoin, `def` si non numérique. */
function coerce(d, v) {
  v = Number(v);
  if (!Number.isFinite(v)) return d.def;
  v = clamp(v, d.min, d.max);
  return d.curve === 'int' || d.curve === 'choice' || d.curve === 'bool' ? Math.round(v) : v;
}

/** Modèle de base : stocke les valeurs courantes (`this.p`) validées par les définitions. */
class Params {
  constructor(defs) { this.defs = defs; this.byId = Object.fromEntries(defs.map((d) => [d.id, d])); this.p = defaults(defs); }
  set(id, v) { const d = this.byId[id]; if (!d) return false; this.p[id] = coerce(d, v); return true; }
  get(id) { return this.p[id]; }
}

return { TAU, clamp, dbToLin, linToDb, midiToHz, hzToMidi, lerp, safe, rng, gauss, Smooth, Biquad, OnePole, DCBlock, DelayLine, P, PCHOICE, PBOOL, toNorm, fromNorm, defaults, coerce, Params };
})();

// ---- node.js ----
__m['node.js'] = (() => {
// Base commune des effets et sources du laboratoire sonore : paramètres lissés à cadence de contrôle (32 échantillons),
// bornage de sécurité de la sortie, sur-échantillonnage ×2 pour les non-linéarités, utilitaires de mélange.
// JavaScript pur : s'exécute à l'identique dans Node (tests, rendu hors ligne) et dans l'AudioWorklet.
const { Params, rng, safe, clamp, lerp, DCBlock, Biquad } = __m['core.js'];
const CTL = 32;
const OUT_LIM = 8;

/**
 * Nœud DSP à paramètres lissés. Les sous-classes définissent :
 *   ctl(q)                       — recalcul des coefficients à partir des valeurs lissées q (appelé tous les 32 échantillons)
 *   run(iL, iR, oL, oR, o, m, q) — traitement de m échantillons à partir de l'indice o (en place possible : iL === oL)
 *   clear()                      — remise à zéro des états (reset)
 * Les paramètres continus (lin / exp) sont lissés (≈ 12 ms) : changer un réglage pendant la lecture ne produit ni clic ni saut.
 * Les paramètres discrets (int / choice / bool) s'appliquent immédiatement.
 */
class FXNode {
  constructor(def, sr = 48000, seed = 1, smoothMs = 12) {
    this.def = def; this.sr = sr; this.r = rng(seed ^ 0x5bd1e995);
    this.params = new Params(def.params); this.p = this.params.p;
    this.q = { ...this.p }; this.tgt = { ...this.p };
    this.cont = def.params.filter((d) => d.curve === 'lin' || d.curve === 'exp').map((d) => d.id);
    this.contSet = new Set(this.cont);
    this.ab = 1 - Math.exp(-CTL / (smoothMs * 0.001 * sr));
    this.tail = 0;
    this.dirty = true;
  }
  set(id, v) {
    if (!this.params.set(id, v)) return;
    if (this.contSet.has(id)) this.tgt[id] = this.p[id]; else { this.q[id] = this.p[id]; this.tgt[id] = this.p[id]; this.dirty = true; this.onSet?.(id); }
  }
  process(inL, inR, outL, outR, n) {
    const q = this.q, t = this.tgt, ab = this.ab, cont = this.cont;
    for (let o = 0; o < n; o += CTL) {
      const m = Math.min(CTL, n - o);
      for (let k = 0; k < cont.length; k++) { const id = cont[k]; q[id] += (t[id] - q[id]) * ab; }
      this.ctl(q);
      this.run(inL, inR, outL, outR, o, m, q);
      for (let i = o; i < o + m; i++) { outL[i] = safe(outL[i], OUT_LIM); outR[i] = safe(outR[i], OUT_LIM); }
    }
  }
  /** Force les valeurs lissées à leurs cibles (utile avant un rendu hors ligne ou après un chargement de preset). */
  snap() { for (const id of this.cont) this.q[id] = this.tgt[id]; this.dirty = true; }
  ctl() {}
  clear() {}
  reset() { this.clear(); }
  viz() { return null; }
}

/** Mélange sec/humide : out = dry + (wet - dry) * mix. */
const mixd = (dry, wet, mix) => dry + (wet - dry) * mix;

/** Gain linéaire depuis un paramètre en dB (−60 ⇒ coupure complète). */
const dbg = (db) => (db <= -59.9 ? 0 : 10 ** (db / 20));

/**
 * Sur-échantillonneur ×2 : FIR passe-bas à 23 coefficients (sinc fenêtré, coupure fs/4 du débit double, somme = 1).
 * up(x, out) écrit les deux échantillons suréchantillonnés dans out[0], out[1] ; down(a, b) filtre et décime.
 * Réduit nettement le repliement des distorsions dures ; latence ≈ 11 échantillons du débit double.
 */
const HB = (() => {
  const N = 23, c = (N - 1) / 2, h = new Float64Array(N);
  let sum = 0;
  for (let i = 0; i < N; i++) { const k = i - c; const sinc = k === 0 ? 0.5 : Math.sin(Math.PI * k / 2) / (Math.PI * k); const w = 0.42 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)) + 0.08 * Math.cos(4 * Math.PI * i / (N - 1)); h[i] = sinc * w; sum += h[i]; }
  for (let i = 0; i < N; i++) h[i] /= sum;
  return h;
})();
class Oversampler2 {
  constructor() { this.N = HB.length; this.bu = new Float64Array(this.N); this.bd = new Float64Array(this.N); this.iu = 0; this.id = 0; }
  up(x, out) {
    const N = this.N, b = this.bu, h = HB;
    b[this.iu] = x; let a0 = 0, a1 = 0;
    for (let k = 0; k < N; k++) { const v = b[(this.iu - (k >> 1) + N) % N]; if ((k & 1) === 0) a0 += h[k] * v; else a1 += h[k] * v; }
    this.iu = (this.iu + 1) % N;
    out[0] = a0 * 2; out[1] = a1 * 2;
  }
  down(a, b2) {
    const N = this.N, b = this.bd, h = HB;
    b[this.id] = a; this.id = (this.id + 1) % N; b[this.id] = b2; this.id = (this.id + 1) % N;
    let acc = 0;
    for (let k = 0; k < N; k++) acc += h[k] * b[(this.id - 1 - k + N * 2) % N];
    return acc;
  }
  reset() { this.bu.fill(0); this.bd.fill(0); this.iu = this.id = 0; }
}

/** Détecteur d'enveloppe (attaque / relâchement en secondes). */
class Env {
  constructor(sr, att = 0.002, rel = 0.08) { this.sr = sr; this.v = 0; this.set(att, rel); }
  set(att, rel) { this.ka = 1 - Math.exp(-1 / (att * this.sr)); this.kr = 1 - Math.exp(-1 / (rel * this.sr)); }
  process(x) { const a = x < 0 ? -x : x; this.v += (a - this.v) * (a > this.v ? this.ka : this.kr); return this.v; }
  reset() { this.v = 0; }
}


return { CTL, FXNode, mixd, dbg, Oversampler2, Env, rng, safe, clamp, lerp, DCBlock, Biquad };
})();

// ---- fx-dist.js ----
__m['fx-dist.js'] = (() => {
// Distorsions, saturations et dégradations : chaque effet agit réellement sur le signal ; chaque paramètre déclaré change le son
// (vérifié par tests/unit/noise-fx-dist.test.mjs). Famille 'fuzz' (distorsion) et 'degrade' (dégradation).
const { P, PCHOICE, lerp, clamp, TAU, rng, gauss, Biquad, DCBlock, OnePole, DelayLine } = __m['core.js'];
const { FXNode, Oversampler2, Env, dbg, mixd } = __m['node.js'];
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

const DIST_FX = DIST;
const DEGRADE_FX = DEG;

return { DIST_FX, DEGRADE_FX, ShapeFX, SHAPE };
})();

// ---- fx-freq.js ----
__m['fx-freq.js'] = (() => {
// Traitements fréquentiels : filtres, filtres en peigne, formants, décalage de fréquence, modulation en anneau.
const { P, PCHOICE, lerp, clamp, TAU, Biquad, DelayLine, DCBlock } = __m['core.js'];
const { FXNode, mixd, dbg } = __m['node.js'];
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
function vowelFormants(v) { v = clamp(v, 0, 4); const i = Math.min(3, Math.floor(v)), f = v - i; return VOWELS[i].map((a, k) => a + (VOWELS[i + 1][k] - a) * f); }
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

const FREQ_FX = FQ;

return { vowelFormants, FREQ_FX };
})();

// ---- fx-time.js ----
__m['fx-time.js'] = (() => {
// Traitements temporels et spatiaux : delays, réverbérations (dont métallique et queue infinie), pitch shifting, freeze, modulation stéréo.
// Toute boucle de réinjection est bornée (saturation douce dans la boucle + blocage du continu) : aucune accumulation incontrôlée.
const { P, PCHOICE, PBOOL, lerp, clamp, TAU, DelayLine, DCBlock, OnePole, Biquad, gauss } = __m['core.js'];
const { FXNode, dbg } = __m['node.js'];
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

const TIME_FX = TM;

return { TIME_FX };
})();

// ---- feedback.js ----
__m['feedback.js'] = (() => {
// FEEDBACK LAB — boucles de réinjection à architecture STABLE : jamais d'emballement possible.
// Garanties (testées) :
//  1. la boucle contient un saturateur à plafond réglable (c·tanh(x/c)) : l'amplitude interne ne dépasse jamais le plafond ;
//  2. un garde d'emballement mesure l'enveloppe de la boucle et réduit son gain (attaque 5 ms) dès qu'elle approche du plafond ;
//  3. un bloqueur de continu évite toute dérive ; le résultat passe en plus par le bornage ±8 de FXNode ;
//  4. kill() vide instantanément tous les états ; stop() fait chuter la boucle en ≈ 40 ms sans clic ;
//  5. freeze() fige la boucle (entrée coupée, gain ≈ 1) ; snapshot()/restore() sauvent et rappellent réglages ET état de la boucle.
// Modes : pipe (guide d'onde / tuyau), larsen (résonance de pièce), tape (bande avec flottement), metal (résonateurs inharmoniques).
// Comportements : de « résonance discrète » (gain bas) à « larsen instable » (gain haut + instabilité), toujours sous le plafond.
const { P, PCHOICE, PBOOL, clamp, lerp, TAU, dbToLin, DelayLine, DCBlock, OnePole, Biquad, gauss, rng } = __m['core.js'];
const { FXNode } = __m['node.js'];
const RATIOS = [1, 2.76, 5.4, 8.93, 13.34, 18.64];
const PARAMS = [
  PCHOICE('mode', 'Mode', ['Tuyau', 'Larsen', 'Bande', 'Métal'], 1),
  P('gain', 'Gain de boucle', 0, 1, 0.7),
  P('pitch', 'Hauteur', 40, 2000, 220, { curve: 'exp', unit: 'Hz' }),
  P('tone', 'Ton (aigus)', 400, 12000, 3500, { curve: 'exp', unit: 'Hz' }),
  P('character', 'Caractère', 0, 1, 0.5),
  P('excite', 'Excitation continue', 0, 1, 0.15),
  P('instab', 'Instabilité', 0, 1, 0.25),
  P('ceiling', 'Plafond de boucle', -30, 0, -9, { unit: 'dB' }),
  PBOOL('freeze', 'Figer', 0),
  P('mix', 'Dry / Wet', 0, 1, 0.75),
];

class Chan {
  constructor(sr, seed) {
    this.dl = new DelayLine(sr * 0.75); this.lp = new OnePole(sr, 3000); this.hp = new DCBlock(sr, 30); this.dc = new DCBlock(sr, 8);
    this.bp = new Biquad(); this.res = RATIOS.map(() => new Biquad()); this.fb = 0; this.env = 0; this.guard = 1; this.drift = 0; this.driftT = 0; this.wow = 0; this.r = rng(seed);
  }
  clear() { this.dl.reset(); this.lp.reset(); this.hp.reset(); this.dc.reset(); this.bp.reset(); for (const b of this.res) b.reset(); this.fb = 0; this.env = 0; this.guard = 1; this.drift = 0; this.driftT = 0; }
}

class FeedbackLab extends FXNode {
  constructor(def, sr, seed) {
    super(def, sr, seed); this.ch = [new Chan(sr, seed * 3 + 1), new Chan(sr, seed * 3 + 2)]; this.ph = 0; this.burst = 0; this.stopG = 1; this.stopT = 1; this.frz = 0; this.kEnvA = 1 - Math.exp(-1 / (0.005 * sr)); this.kEnvR = 1 - Math.exp(-1 / (0.15 * sr));
    this.kGa = 1 - Math.exp(-1 / (0.005 * sr)); this.kGr = 1 - Math.exp(-1 / (0.4 * sr)); this.kStop = 1 - Math.exp(-1 / (0.012 * sr)); this.stopped = false;
  }
  /** Impulsion d'excitation (bruit blanc ≈ 25 ms) injectée dans la boucle. */
  trigger(amount = 1) { this.burst = Math.round(0.025 * this.sr); this.burstAmt = amount; if (this.stopped) this.resume(); }
  /** Coupe immédiatement : le son tombe en ≈ 40 ms puis la boucle est vidée. */
  stop() { this.stopped = true; this.stopT = 0; }
  resume() { this.stopped = false; this.stopT = 1; }
  kill() { for (const c of this.ch) c.clear(); this.stopG = this.stopped ? 0 : 1; this.burst = 0; }
  clear() { this.kill(); }
  snapshot() { return { p: { ...this.p }, dl: this.ch.map((c) => ({ buf: Float32Array.from(c.dl.buf), w: c.dl.w, fb: c.fb, env: c.env, guard: c.guard, z: [c.lp.y, c.bp.z1, c.bp.z2, ...c.res.flatMap((b) => [b.z1, b.z2])] })) }; }
  restore(s) {
    if (!s) return; for (const [k, v] of Object.entries(s.p)) this.set(k, v); this.snap();
    s.dl.forEach((d, i) => { const c = this.ch[i]; c.dl.buf.set(d.buf); c.dl.w = d.w; c.fb = d.fb; c.env = d.env; c.guard = d.guard; c.lp.y = d.z[0]; c.bp.z1 = d.z[1]; c.bp.z2 = d.z[2]; c.res.forEach((b, k) => { b.z1 = d.z[3 + k * 2]; b.z2 = d.z[4 + k * 2]; }); });
  }
  ctl(q) {
    const sr = this.sr, mode = q.mode | 0;
    this.c = dbToLin(q.ceiling); this.g = lerp(0.5, 1.07, q.gain) ; this.frz = q.freeze ? 1 : 0;
    this.ph += TAU * 0.35 * CTLN / sr;
    for (let k = 0; k < 2; k++) {
      const c = this.ch[k];
      c.driftT += (gauss(c.r) * 0.4 - c.driftT) * 0.01; c.drift += (c.driftT - c.drift) * 0.05;
      const dr = c.drift * q.instab, f = q.pitch * 2 ** (dr * 0.35);
      c.lp.setHz((this.frz ? Math.min(q.tone, 1800) : q.tone) * (mode === 0 ? lerp(0.35, 1.6, q.character) : 1));
      if (mode === 1) c.bp.set('bp', f * (k ? 1.004 : 1), lerp(8, 60, q.character), 0, sr);
      else if (mode === 3) { const Q = lerp(25, 220, q.character), sp = lerp(0.8, 1.25, q.character); for (let r = 0; r < RATIOS.length; r++) c.res[r].set('bp', f * (1 + (RATIOS[r] - 1) * sp) * (k ? 1.003 : 1), Q, 0, sr); }
    }
  }
  run(iL, iR, oL, oR, o, m, q) {
    const sr = this.sr, mode = q.mode | 0, cc = this.c, g0 = this.g, frz = this.frz, ex = q.excite * 0.05 * cc;
    const inG = frz ? 0 : 1;
    for (let i = o; i < o + m; i++) {
      this.stopG += (this.stopT - this.stopG) * this.kStop; if (this.stopped && this.stopG < 1e-4) { this.stopG = 0; if (this.ch[0].env > 0) this.kill(); }
      for (let k = 0; k < 2; k++) {
        const c = this.ch[k], x = (k ? iR : iL)[i];
        let ns = (c.r() * 2 - 1) * ex; if (this.burst > 0) ns += (c.r() * 2 - 1) * 0.4 * cc * this.burstAmt;
        if (frz && !c.held) { c.held = true; c.hold = Math.max(c.env, 1e-6); } else if (!frz) c.held = false;
        const gEff = (frz ? 1 + clamp((c.hold - c.env) / c.hold, -1, 1) * 0.02 : g0) * c.guard;
        let s = x * inG * 0.5 + ns + c.fb * gEff, y;
        // saturateur à plafond : toute la boucle reste sous cc
        s = cc * Math.tanh(s / cc);
        if (mode === 0) {
          const L = clamp(sr / (q.pitch * 2 ** (c.drift * q.instab * 0.35)) - 1.5, 6, c.dl.n - 8);
          c.dl.write(s); y = c.dl.readHermite(L); c.fb = c.lp.process(y);
        } else if (mode === 1) {
          y = c.bp.process(s) * (1 + q.character * 2); c.fb = y * 0.9 + c.dl.readHermite(clamp(7 + c.drift * q.instab * 20, 2, 400)) * 0.1; c.dl.write(y);
        } else if (mode === 2) {
          const L = clamp((0.03 + q.character * 0.5) * sr * (1 + 0.003 * q.instab * Math.sin(this.ph * 2 + k) + 0.01 * q.instab * c.drift), 40, c.dl.n - 8);
          c.dl.write(s); y = c.dl.readHermite(L); c.fb = c.hp.process(c.lp.process(y));
        } else {
          let sum = 0; for (let r = 0; r < RATIOS.length; r++) sum += c.res[r].process(s) * (1 / Math.sqrt(1 + r * 0.7));
          y = sum * 1.6; c.fb = y;
        }
        if (mode === 1 || mode === 3) c.fb = c.lp.process(c.fb);
        c.fb = c.dc.process(c.fb);
        // garde d'emballement
        const ay = y < 0 ? -y : y; c.env += (ay - c.env) * (ay > c.env ? this.kEnvA : this.kEnvR);
        const tg = c.env > cc * 0.8 ? clamp(cc * 0.8 / c.env, 0.25, 1) : 1; c.guard += (tg - c.guard) * (tg < c.guard ? this.kGa : this.kGr);
        const wet = cc * Math.tanh(y / cc) * this.stopG;
        (k ? oR : oL)[i] = x * (1 - q.mix) + wet * q.mix * 1.4;
      }
      if (this.burst > 0) this.burst--;
    }
  }
  viz() { return { level: Math.max(this.ch[0].env, this.ch[1].env), guard: Math.min(this.ch[0].guard, this.ch[1].guard), ceiling: this.c, stopped: this.stopped }; }
}
const CTLN = 32;
const FEEDBACK_FX = {
  feedbacklab: { id: 'feedbacklab', label: 'Feedback Lab', family: 'feedback', params: PARAMS, create: (sr, seed = 1) => new FeedbackLab(FEEDBACK_FX.feedbacklab, sr, seed),
    intensity: (t) => ({ gain: lerp(0.4, 1, t), instab: lerp(0.05, 0.9, t), excite: lerp(0.05, 0.4, t), mix: lerp(0.5, 0.9, t) }) },
};

return { FEEDBACK_FX, FeedbackLab };
})();

// ---- granular.js ----
__m['granular.js'] = (() => {
// GRANULAR DESTROYER — le signal entrant est écrit en continu dans un tampon circulaire ; des grains fenêtrés (Hann) y sont relus
// avec position, hauteur, sens et durée dispersés, puis détruits (saturation + réduction de résolution + découpe aléatoire).
// Freeze : l'écriture s'arrête, le tampon devient la matière première (les grains continuent de la sculpter).
// Sécurité : 32 grains maximum, normalisation par la densité, saturation douce, bloqueur de continu.
const { P, PBOOL, PCHOICE, clamp, lerp, TAU, DCBlock } = __m['core.js'];
const { FXNode } = __m['node.js'];
const MAXG = 32;
class Granular extends FXNode {
  constructor(def, sr, seed) {
    super(def, sr, seed); this.n = Math.round(sr * 3); this.buf = [new Float32Array(this.n), new Float32Array(this.n)]; this.w = 0;
    this.G = Array.from({ length: MAXG }, () => ({ on: false, pos: 0, rate: 1, age: 0, len: 1, pan: 0, gate: 1 })); this.acc = 0; this.dc = [new DCBlock(sr), new DCBlock(sr)]; this.hold = 0; this.gl = 0; this.gr = 0;
  }
  spawn(q) {
    const g = this.G.find((x) => !x.on); if (!g) return; const r = this.r, sr = this.sr;
    const win = clamp(q.span * 0.001 * sr, 256, this.n - 8);
    const base = q.position * win; const scat = (r() * 2 - 1) * q.scatter * win * 0.5;
    const back = clamp(base + scat + 64, 64, this.n - 8);
    const pr = q.pitch + (r() * 2 - 1) * q.spray; const rev = r() < q.reverse;
    g.rate = 2 ** (pr / 12) * (rev ? -1 : 1); g.len = Math.max(96, Math.round(q.size * 0.001 * sr * (0.5 + r())));
    const w = this.hold ? this.hw : this.w;
    g.pos = w - back + (rev ? g.len : 0); g.age = 0; g.on = true; g.pan = (r() * 2 - 1) * q.stereo; g.gate = r() < q.stutter ? 0 : 1;
  }
  run(iL, iR, oL, oR, o, m, q) {
    const n = this.n, per = this.sr / q.density, dr = q.destroy, drive = 1 + dr * 14, qb = Math.round(lerp(14, 3, dr)), steps = 2 ** qb, hold = q.freeze ? 1 : 0;
    if (hold && !this.hold) { this.hold = 1; this.hw = this.w; } else if (!hold) this.hold = 0;
    const norm = 1 / Math.sqrt(Math.max(1, q.density * q.size * 0.001));
    for (let i = o; i < o + m; i++) {
      if (!this.hold) { this.buf[0][this.w] = iL[i]; this.buf[1][this.w] = iR[i]; this.w = (this.w + 1) % n; }
      this.acc += 1; if (this.acc >= per) { this.acc -= per * (0.5 + this.r()); this.spawn(q); }
      let aL = 0, aR = 0;
      for (const g of this.G) {
        if (!g.on) continue;
        const w = 0.5 - 0.5 * Math.cos(TAU * g.age / g.len); let p = g.pos; p = ((p % n) + n) % n; const i0 = Math.floor(p), f = p - i0, i1 = (i0 + 1) % n;
        if (g.gate) { const vl = this.buf[0][i0] + (this.buf[0][i1] - this.buf[0][i0]) * f, vr = this.buf[1][i0] + (this.buf[1][i1] - this.buf[1][i0]) * f; aL += vl * w * (1 - Math.max(0, g.pan)); aR += vr * w * (1 + Math.min(0, g.pan)); }
        g.pos += g.rate; g.age++; if (g.age >= g.len) g.on = false;
      }
      aL *= norm * 1.8; aR *= norm * 1.8;
      if (dr > 0.001) { aL = Math.tanh(aL * drive) / Math.tanh(drive * 0.5 + 0.5); aR = Math.tanh(aR * drive) / Math.tanh(drive * 0.5 + 0.5); aL = Math.round(aL * steps) / steps; aR = Math.round(aR * steps) / steps; }
      aL = this.dc[0].process(aL); aR = this.dc[1].process(aR);
      oL[i] = iL[i] * (1 - q.mix) + aL * q.mix; oR[i] = iR[i] * (1 - q.mix) + aR * q.mix;
    }
  }
  clear() { this.buf[0].fill(0); this.buf[1].fill(0); for (const g of this.G) g.on = false; for (const d of this.dc) d.reset(); this.hold = 0; this.acc = 0; }
}
const GRAIN_FX = {
  granulardestroyer: { id: 'granulardestroyer', label: 'Granular Destroyer', family: 'grain',
    params: [P('size', 'Taille des grains', 10, 500, 90, { curve: 'exp', unit: 'ms' }), P('density', 'Densité', 1, 80, 18, { curve: 'exp', unit: '/s' }), P('span', 'Fenêtre de lecture', 100, 2800, 900, { curve: 'exp', unit: 'ms' }), P('position', 'Position', 0, 1, 0.5), P('scatter', 'Dispersion de position', 0, 1, 0.5),
      P('pitch', 'Hauteur', -24, 24, 0, { unit: 'demi-tons' }), P('spray', 'Dispersion de hauteur', 0, 12, 2, { unit: 'demi-tons' }), P('reverse', 'Grains inversés', 0, 1, 0.2), P('stutter', 'Trous (bégaiement)', 0, 0.9, 0.1), P('stereo', 'Dispersion stéréo', 0, 1, 0.6),
      P('destroy', 'Destruction', 0, 1, 0.3), PBOOL('freeze', 'Figer le tampon', 0), P('mix', 'Dry / Wet', 0, 1, 0.8)],
    create: (sr, seed = 1) => new Granular(GRAIN_FX.granulardestroyer, sr, seed),
    intensity: (t) => ({ destroy: lerp(0.1, 1, t), density: lerp(8, 50, t), spray: lerp(0, 10, t), reverse: lerp(0, 0.5, t), stutter: lerp(0, 0.5, t), mix: lerp(0.5, 1, t) }) },
};

return { GRAIN_FX };
})();

// ---- drone.js ----
__m['drone.js'] = (() => {
// INFINITE DRONE — transforme n'importe quel signal en nappe soutenue : la dernière tranche du son est capturée, bouclée en fondu
// enchaîné par 1 à 4 voix désaccordées (intervalles réglables), filtrée par une évolution lente, et maintenue à niveau constant
// (contrôle de gain automatique) : le drone tient indéfiniment sans grossir ni s'éteindre.
const { P, PBOOL, PCHOICE, clamp, lerp, TAU, Biquad, DCBlock } = __m['core.js'];
const { FXNode } = __m['node.js'];
const INTERVALS = [[0, -12, 7, 12], [0, -12, -5, 12], [0, -12, -24, 7], [0, 3, 7, 12], [0, 1, 6, 13]];
class Drone extends FXNode {
  constructor(def, sr, seed) {
    super(def, sr, seed); this.n = Math.round(sr * 3); this.ring = [new Float32Array(this.n), new Float32Array(this.n)]; this.cap = [new Float32Array(this.n), new Float32Array(this.n)];
    this.w = 0; this.filled = 0; this.len = 0; this.state = 0; this.V = Array.from({ length: 4 }, (_, k) => ({ p: 0, p2: 0, lfo: this.r() * TAU, off: (k * 0.37) % 1 })); this.lp = [new Biquad(), new Biquad()]; this.dc = [new DCBlock(sr), new DCBlock(sr)];
    this.ph = 0; this.lvl = 0; this.gain = 1; this.target = 0; this.inEnv = 0; this.cnt = 0;
  }
  capture(Lw) { this.len = Lw; for (let ch = 0; ch < 2; ch++) for (let k = 0; k < Lw; k++) this.cap[ch][k] = this.ring[ch][(this.w - Lw + k + this.n * 2) % this.n]; let e = 0; for (let k = 0; k < Lw; k++) e += this.cap[0][k] * this.cap[0][k] + this.cap[1][k] * this.cap[1][k]; this.target = Math.sqrt(e / (2 * Lw)); this.state = 1; for (const v of this.V) { v.p = (v.off * Lw) % Lw; } this.gain = 1; }
  ctl(q) {
    this.ph += TAU * q.evolve * 32 / this.sr;
    const fc = 200 * 2 ** (lerp(0, 6.2, clamp(q.bright + (Math.sin(this.ph) * 0.5 * q.depth), 0, 1)));
    this.lp[0].set('lp', fc, 0.9, 0, this.sr); this.lp[1].set('lp', fc * 1.03, 0.9, 0, this.sr);
  }
  run(iL, iR, oL, oR, o, m, q) {
    const n = this.n, Lw = Math.max(2048, Math.round(q.size * 0.001 * this.sr)), voices = q.voices | 0, iv = INTERVALS[q.intervals | 0], det = q.detune / 1200, want = q.hold ? 1 : 0;
    for (let i = o; i < o + m; i++) {
      this.ring[0][this.w] = iL[i]; this.ring[1][this.w] = iR[i]; this.w = (this.w + 1) % n; if (this.filled < n) this.filled++;
      const ab = Math.abs(iL[i]) + Math.abs(iR[i]); this.inEnv += (ab - this.inEnv) * 0.0004;
      if (want && this.state === 0 && this.filled > Lw + 64) this.capture(Lw);
      if (!want && this.state === 1) this.state = 0;
      let wl = 0, wr = 0;
      if (this.state === 1) {
        const L = this.len;
        for (let k = 0; k < voices; k++) {
          const v = this.V[k], rate = 2 ** (iv[k] / 12 + det * (k % 2 ? 1 : -1) * (k + 1) * 0.5); const a = Math.sin(Math.PI * v.p / L) ** 2; let p2 = (v.p + L / 2) % L; const b = Math.sin(Math.PI * p2 / L) ** 2;
          const pi = (x) => { const i0 = Math.floor(x) % L, i1 = (i0 + 1) % L, f = x - Math.floor(x); return [this.cap[0][i0] + (this.cap[0][i1] - this.cap[0][i0]) * f, this.cap[1][i0] + (this.cap[1][i1] - this.cap[1][i0]) * f]; };
          const A = pi(v.p), B = pi(p2); const pan = voices > 1 ? (k / (voices - 1)) * 2 - 1 : 0; const gl = 1 - Math.max(0, pan) * 0.6, gr = 1 + Math.min(0, pan) * 0.6;
          wl += (A[0] * a + B[0] * b) * gl; wr += (A[1] * a + B[1] * b) * gr; v.p += rate; if (v.p >= L) v.p -= L;
        }
        wl /= Math.sqrt(voices); wr /= Math.sqrt(voices);
      }
      wl = this.dc[0].process(this.lp[0].process(wl)); wr = this.dc[1].process(this.lp[1].process(wr));
      // CAG : ramène le niveau du drone à celui de la capture (ou au niveau cible), gain borné
      this.lvl += ((Math.abs(wl) + Math.abs(wr)) * 0.5 - this.lvl) * 0.0003;
      if (this.state === 1 && ++this.cnt >= 64) { this.cnt = 0; const tg = this.target > 1e-6 ? clamp(this.target * 0.9 / Math.max(this.lvl, 1e-6), 0.2, 4) : 1; this.gain += (tg - this.gain) * 0.01; }
      const fade = this.state === 1 ? 1 : 0; this.fd = (this.fd || 0) + (fade - (this.fd || 0)) * 0.0008;
      const g = this.gain * this.fd * q.level;
      const yl = Math.tanh(wl * g), yr = Math.tanh(wr * g);
      oL[i] = iL[i] * (1 - q.mix) + yl * q.mix; oR[i] = iR[i] * (1 - q.mix) + yr * q.mix;
    }
  }
  clear() { for (let k = 0; k < 2; k++) { this.ring[k].fill(0); this.cap[k].fill(0); this.lp[k].reset(); this.dc[k].reset(); } this.filled = 0; this.state = 0; this.fd = 0; this.gain = 1; this.lvl = 0; }
}
const DRONE_FX = {
  infinitedrone: { id: 'infinitedrone', label: 'Infinite Drone', family: 'time',
    params: [PBOOL('hold', 'Maintenir', 1), P('size', 'Tranche capturée', 150, 2500, 900, { curve: 'exp', unit: 'ms' }), P('voices', 'Voix', 1, 4, 3, { curve: 'int' }), PCHOICE('intervals', 'Intervalles', ['Octaves + quinte', 'Sous-grave + quarte', 'Abysse', 'Accord mineur', 'Tension (triton)'], 0),
      P('detune', 'Désaccord', 0, 60, 12, { unit: 'cents' }), P('bright', 'Brillance', 0, 1, 0.55), P('evolve', 'Vitesse d’évolution', 0.02, 1, 0.12, { curve: 'exp', unit: 'Hz' }), P('depth', 'Profondeur d’évolution', 0, 1, 0.5), P('level', 'Niveau', 0.3, 2, 1), P('mix', 'Dry / Wet', 0, 1, 0.85)],
    create: (sr, seed = 1) => new Drone(DRONE_FX.infinitedrone, sr, seed),
    intensity: (t) => ({ voices: Math.round(lerp(2, 4, t)), detune: lerp(4, 40, t), depth: lerp(0.2, 1, t), mix: lerp(0.6, 1, t) }) },
};

return { DRONE_FX };
})();

// ---- stft.js ----
__m['stft.js'] = (() => {
// FFT radix-2 en place + analyse/synthèse STFT à recouvrement (fenêtre racine de Hann ×2, recouvrement 75 %, gain unitaire).
// Latence = taille de fenêtre (N échantillons). JavaScript pur, sans allocation dans le chemin audio.
class FFT {
  constructor(n) {
    this.n = n; this.cos = new Float64Array(n / 2); this.sin = new Float64Array(n / 2); this.rev = new Uint32Array(n);
    for (let i = 0; i < n / 2; i++) { this.cos[i] = Math.cos(2 * Math.PI * i / n); this.sin[i] = -Math.sin(2 * Math.PI * i / n); }
    const bits = Math.log2(n) | 0; for (let i = 0; i < n; i++) { let r = 0, x = i; for (let b = 0; b < bits; b++) { r = (r << 1) | (x & 1); x >>= 1; } this.rev[i] = r; }
  }
  /** Transformée directe (inverse = true : transformée inverse normalisée par 1/n). */
  transform(re, im, inverse = false) {
    const n = this.n, rev = this.rev;
    for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let i = 0; i < n; i += size) for (let j = 0, k = 0; j < half; j++, k += step) {
        const wr = this.cos[k], wi = inverse ? -this.sin[k] : this.sin[k]; const a = i + j, b = a + half;
        const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
    if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  }
}

/**
 * Processeur STFT mono. frame(re, im) est appelé tous les `hop` échantillons avec le spectre (n bins complexes) et le modifie en place.
 * process(x) : un échantillon entrant → un échantillon sortant (retard = n).
 */
class STFT {
  constructor(n = 1024, hop = 256, frame = () => {}) {
    this.n = n; this.hop = hop; this.fft = new FFT(n); this.frame = frame;
    this.win = new Float64Array(n); for (let i = 0; i < n; i++) this.win[i] = Math.sqrt(0.5 - 0.5 * Math.cos(2 * Math.PI * i / n));
    this.inb = new Float64Array(n); this.acc = new Float64Array(n); this.re = new Float64Array(n); this.im = new Float64Array(n);
    this.w = 0; this.rp = 0; this.cnt = 0; this.scale = hop / n * 2 / 2; // somme de Hann à 75 % = 2 → ×0,5
    this.scale = 0.5;
  }
  reset() { this.inb.fill(0); this.acc.fill(0); this.w = this.rp = this.cnt = 0; }
  process(x) {
    const n = this.n; this.inb[this.w] = x; this.w = (this.w + 1) % n;
    const y = this.acc[this.rp]; this.acc[this.rp] = 0; this.rp = (this.rp + 1) % n;
    if (++this.cnt >= this.hop) {
      this.cnt = 0; const re = this.re, im = this.im, win = this.win;
      for (let k = 0; k < n; k++) { re[k] = this.inb[(this.w + k) % n] * win[k]; im[k] = 0; }
      this.fft.transform(re, im); this.frame(re, im); this.fft.transform(re, im, true);
      for (let k = 0; k < n; k++) this.acc[(this.rp + k) % n] += re[k] * win[k] * this.scale;
    }
    return y;
  }
}

return { FFT, STFT };
})();

// ---- spectral.js ----
__m['spectral.js'] = (() => {
// SPECTRAL MANIPULATOR — vrai traitement STFT (fenêtres de 1024, recouvrement 75 %, latence ≈ 21 ms).
// Masque dessiné : 64 bandes réparties en échelle logarithmique de 40 Hz à 16 kHz, gain 0…2 par bande ; il MULTIPLIE réellement
// l'amplitude de chaque bin (interpolation linéaire entre bandes). Un test mesure l'énergie d'une bande effacée.
// Autres opérations : gel du spectre, étalement temporel, flou fréquentiel, décalage de bins, brouillage de phase, inclinaison.
const { P, PBOOL, clamp, lerp, TAU, rng } = __m['core.js'];
const { FXNode } = __m['node.js'];
const { STFT } = __m['stft.js'];
const { DelayLine } = __m['core.js'];
const BANDS = 64, F_LO = 40, F_HI = 16000;
const bandOfHz = (hz) => clamp(Math.log(hz / F_LO) / Math.log(F_HI / F_LO), 0, 1) * (BANDS - 1);
const hzOfBand = (b) => F_LO * (F_HI / F_LO) ** (b / (BANDS - 1));
const N = 1024, HOP = 256;

class Spectral extends FXNode {
  constructor(def, sr, seed) {
    super(def, sr, seed); this.mask = new Float32Array(BANDS).fill(1); this.maskBin = new Float32Array(N / 2 + 1).fill(1); this.maskDirty = true;
    this.mag = [new Float64Array(N / 2 + 1), new Float64Array(N / 2 + 1)]; this.held = [new Float64Array(N / 2 + 1), new Float64Array(N / 2 + 1)]; this.hph = [new Float64Array(N / 2 + 1), new Float64Array(N / 2 + 1)]; this.tmp = new Float64Array(N / 2 + 1); this.sm = [new Float64Array(N / 2 + 1), new Float64Array(N / 2 + 1)];
    this.holdOn = false; this.cur = 0; this.q2 = null;
    this.st = [0, 1].map((ch) => new STFT(N, HOP, (re, im) => this.frame(ch, re, im)));
    this.dly = [new DelayLine(N + 8), new DelayLine(N + 8)];
  }
  /** Fixe le masque : tableau de BANDS gains (0…2). Appelable à tout moment. */
  setMask(arr) { for (let i = 0; i < BANDS; i++) this.mask[i] = clamp(+arr[i] || 0, 0, 2); this.maskDirty = true; }
  getMask() { return Float32Array.from(this.mask); }
  buildMaskBins() {
    const b = this.maskBin, sr = this.sr; for (let k = 0; k <= N / 2; k++) { const hz = k * sr / N; const x = bandOfHz(Math.max(hz, F_LO)); const i0 = Math.floor(x), i1 = Math.min(BANDS - 1, i0 + 1), f = x - i0; b[k] = hz < F_LO ? this.mask[0] : this.mask[i0] + (this.mask[i1] - this.mask[i0]) * f; }
    this.maskDirty = false;
  }
  frame(ch, re, im) {
    const q = this.q2, H = N / 2, mag = this.mag[ch], held = this.held[ch], sm = this.sm[ch];
    if (this.maskDirty) this.buildMaskBins();
    for (let k = 0; k <= H; k++) mag[k] = Math.hypot(re[k], im[k]);
    // phase
    const ph = this.tmp; for (let k = 0; k <= H; k++) ph[k] = Math.atan2(im[k], re[k]);
    // étalement temporel
    if (q.smear > 0.001) { const a = 1 - q.smear * 0.95; for (let k = 0; k <= H; k++) { sm[k] += (mag[k] - sm[k]) * (mag[k] > sm[k] ? Math.min(1, a * 2) : a); mag[k] = sm[k]; } } else for (let k = 0; k <= H; k++) sm[k] = mag[k];
    // gel
    if (q.freeze) { if (!this.holdOn) { held.set(mag); this.hph[ch].set(ph); this.holdOn = true; } for (let k = 0; k <= H; k++) { mag[k] = held[k]; this.hph[ch][k] += TAU * k * HOP / N; ph[k] = this.hph[ch][k]; } } else if (ch === 1 || true) this.holdOn = false;
    // flou fréquentiel
    const bw = Math.round(q.blur * 12); if (bw > 0) { const t = this.sm2 || (this.sm2 = new Float64Array(H + 1)); for (let k = 0; k <= H; k++) { let s = 0, c = 0; for (let d = -bw; d <= bw; d++) { const j = k + d; if (j >= 0 && j <= H) { s += mag[j]; c++; } } t[k] = s / c; } for (let k = 0; k <= H; k++) mag[k] = t[k]; }
    // décalage de bins
    const sh = Math.round(q.shift); if (sh !== 0) { const t = this.sm3 || (this.sm3 = new Float64Array(H + 1)); for (let k = 0; k <= H; k++) { const j = k - sh; t[k] = j >= 0 && j <= H ? mag[j] : 0; } for (let k = 0; k <= H; k++) mag[k] = t[k]; }
    // masque dessiné + inclinaison
    for (let k = 0; k <= H; k++) { const tilt = q.tilt !== 0 ? 2 ** (q.tilt * Math.log2(Math.max(k, 1) / 40) / 6.02 * 3) : 1; mag[k] *= this.maskBin[k] * tilt; }
    // brouillage de phase
    const sc = q.scramble; for (let k = 0; k <= H; k++) { const p = ph[k] + (this.r() * 2 - 1) * Math.PI * sc; re[k] = mag[k] * Math.cos(p); im[k] = mag[k] * Math.sin(p); if (k > 0 && k < H) { re[N - k] = re[k]; im[N - k] = -im[k]; } }
    im[0] = 0; im[H] = 0;
  }
  run(iL, iR, oL, oR, o, m, q) {
    this.q2 = q;
    for (let i = o; i < o + m; i++) {
      const xl = iL[i], xr = iR[i]; const wl = this.st[0].process(xl), wr = this.st[1].process(xr);
      this.dly[0].write(xl); this.dly[1].write(xr); const dl = this.dly[0].read(N), dr = this.dly[1].read(N);
      oL[i] = dl + (wl - dl) * q.mix; oR[i] = dr + (wr - dr) * q.mix;
    }
  }
  clear() { for (const s of this.st) s.reset(); for (const d of this.dly) d.reset(); for (const a of [...this.sm, ...this.held]) a.fill(0); this.holdOn = false; }
  viz() { return { mask: this.getMask(), mag: this.mag[0] }; }
}
const SPECTRAL_FX = {
  spectral: { id: 'spectral', label: 'Spectral Manipulator', family: 'spectral',
    params: [P('smear', 'Étalement temporel', 0, 1, 0), P('blur', 'Flou fréquentiel', 0, 1, 0), P('shift', 'Décalage de bins', -40, 40, 0, { unit: 'bins' }), P('scramble', 'Brouillage de phase', 0, 1, 0), P('tilt', 'Inclinaison', -1, 1, 0), PBOOL('freeze', 'Geler le spectre', 0), P('mix', 'Dry / Wet', 0, 1, 1)],
    create: (sr, seed = 1) => new Spectral(Spectral.def || (Spectral.def = SPECTRAL_FX.spectral), sr, seed),
    intensity: (t) => ({ smear: lerp(0, 0.8, t), blur: lerp(0, 0.6, t), scramble: lerp(0, 0.8, t), shift: Math.round(lerp(0, 20, t)), mix: lerp(0.6, 1, t) }) },
};

return { BANDS, bandOfHz, hzOfBand, SPECTRAL_FX, Spectral };
})();

// ---- fuzzarch.js ----
__m['fuzzarch.js'] = (() => {
// FUZZ ARCHITECT — chaîne de distorsion composable : 4 étages ordonnables (chaque étage choisit sa non-linéarité ou reste éteint),
// filtres avant (passe-haut / passe-bas) et après, gain d'entrée, drive global réparti sur les étages actifs, symétrie, ton, sortie, dry/wet.
// L'ordre des étages change le résultat (fuzz → repli ≠ repli → fuzz) : c'est vérifié par test.
const { P, PCHOICE, lerp, clamp, Biquad, DCBlock } = __m['core.js'];
const { FXNode, dbg } = __m['node.js'];
const { DIST_FX } = __m['fx-dist.js'];
const STAGE_KINDS = ['off', 'hardclip', 'softclip', 'waveshaper', 'saturation', 'fuzz', 'overdrive', 'heavy', 'asym', 'foldback'];
const KIND_LABELS = ['— éteint —', ...STAGE_KINDS.slice(1).map((k) => DIST_FX[k].label)];
const BLK = 32;

class FuzzArch extends FXNode {
  constructor(def, sr, seed) {
    super(def, sr, seed); this.pool = [0, 1, 2, 3].map(() => ({})); this.sL = new Float32Array(BLK); this.sR = new Float32Array(BLK);
    this.pre = [new Biquad(), new Biquad(), new Biquad(), new Biquad()]; this.post = [new Biquad(), new Biquad()]; this.postHp = [new Biquad(), new Biquad()]; this.dc = [new DCBlock(sr), new DCBlock(sr)];
    this.active = [];
  }
  child(slot, kind) { const pl = this.pool[slot]; if (!pl[kind]) pl[kind] = DIST_FX[kind].create(this.sr, 100 + slot * 11); return pl[kind]; }
  ctl(q) {
    this.active = []; for (let s = 0; s < 4; s++) { const k = STAGE_KINDS[q['stage' + (s + 1)] | 0]; if (k !== 'off') this.active.push([s, k]); }
    const n = Math.max(1, this.active.length), per = q.drive / n + (n > 1 ? 2 : 0), sr = this.sr;
    for (const [s, k] of this.active) { const c = this.child(s, k); c.set('drive', clamp(per, 0, 48)); c.set('symmetry', q.symmetry); c.set('level', 0); c.set('mix', 1); c.set('tone', 18000); }
    this.gIn = dbg(q.input); this.gOut = dbg(q.output);
    this.pre[0].set('hp', q.prehp, 0.707, 0, sr); this.pre[1].set('hp', q.prehp, 0.707, 0, sr); this.pre[2].set('lp', q.prelp, 0.707, 0, sr); this.pre[3].set('lp', q.prelp, 0.707, 0, sr);
    for (let c = 0; c < 2; c++) { this.post[c].set('lp', q.tone, 0.707, 0, sr); this.postHp[c].set('hp', q.posthp, 0.707, 0, sr); }
  }
  run(iL, iR, oL, oR, o, m, q) {
    const a = this.sL, b = this.sR, gi = this.gIn, go = this.gOut;
    for (let i = 0; i < m; i++) { a[i] = this.pre[2].process(this.pre[0].process(iL[o + i])) * gi; b[i] = this.pre[3].process(this.pre[1].process(iR[o + i])) * gi; }
    for (const [s, k] of this.active) this.child(s, k).process(a, b, a, b, m);
    for (let i = 0; i < m; i++) {
      let yl = this.dc[0].process(this.postHp[0].process(this.post[0].process(a[i]))) * go, yr = this.dc[1].process(this.postHp[1].process(this.post[1].process(b[i]))) * go;
      oL[o + i] = iL[o + i] + (yl - iL[o + i]) * q.mix; oR[o + i] = iR[o + i] + (yr - iR[o + i]) * q.mix;
    }
  }
  clear() { for (const pl of this.pool) for (const c of Object.values(pl)) c.reset(); for (const f of [...this.pre, ...this.post, ...this.postHp]) f.reset(); for (const d of this.dc) d.reset(); }
  viz() { return { stages: this.active.map(([, k]) => k) }; }
}
const st = (i, def) => PCHOICE('stage' + i, 'Étage ' + i, KIND_LABELS, def);
const FUZZ_ARCH = {
  fuzzarch: { id: 'fuzzarch', label: 'Fuzz Architect', family: 'fuzz',
    params: [st(1, 5), st(2, 9), st(3, 0), st(4, 0), P('input', 'Gain d’entrée', -24, 24, 0, { unit: 'dB' }), P('drive', 'Drive global', 0, 60, 24, { unit: 'dB' }), P('symmetry', 'Symétrie', -1, 1, 0.2),
      P('prehp', 'Filtre avant : passe-haut', 20, 2000, 80, { curve: 'exp', unit: 'Hz' }), P('prelp', 'Filtre avant : passe-bas', 800, 18000, 12000, { curve: 'exp', unit: 'Hz' }), P('posthp', 'Filtre après : passe-haut', 20, 1000, 30, { curve: 'exp', unit: 'Hz' }),
      P('tone', 'Ton (filtre après : passe-bas)', 500, 18000, 7000, { curve: 'exp', unit: 'Hz' }), P('output', 'Sortie', -30, 6, -9, { unit: 'dB' }), P('mix', 'Dry / Wet', 0, 1, 1)],
    create: (sr, seed = 1) => new FuzzArch(FUZZ_ARCH.fuzzarch, sr, seed), intensity: (t) => ({ drive: lerp(10, 54, t), mix: lerp(0.5, 1, t), stage3: t > 0.6 ? 7 : 0 }) },
};

return { STAGE_KINDS, FUZZ_ARCH };
})();

// ---- sources.js ----
__m['sources.js'] = (() => {
// 16 sources sonores du moteur de sound design de BUBU LARSEN (bruits, tonales, textures).
// JavaScript pur, aucun DOM / Web Audio : s'exécute à l'identique dans Node (tests, rendu hors ligne) et dans l'AudioWorklet.
// Contrat : docs/ENGINE-CONTRACT.md. Chaque source écrit en stéréo (ÉCRASE outL/outR), démarre immédiatement, boucle à l'infini,
// niveau par défaut ≈ −18…−12 dBFS RMS. Aucune allocation dans process(), PRNG déterministe (rng(seed)), jamais de NaN/Inf.
//
// Architecture commune (classe Base) :
//  - les paramètres continus sont lissés à cadence de contrôle (tous les CTL = 16 échantillons, constante de temps ≥ 12 ms) ;
//  - chaque source implémente ctl() (recalcul des coefficients) et run() (boucle audio par échantillon) ;
//  - le niveau (`level`, dB RMS visé) et la largeur stéréo (`width`) sont communs ; la sortie passe par un limiteur doux (±3,5)
//    qui laisse intact tout ce qui est sous ±1 : dernier rempart, jamais un effet audible aux réglages normaux.
const { TAU, clamp, dbToLin, midiToHz, rng, gauss, safe, Smooth, Biquad, OnePole, DCBlock, DelayLine, P, PCHOICE, PBOOL, Params } = __m['core.js'];
const CTL = 16; // période de contrôle en échantillons

// ---------- utilitaires internes ----------
/** Limiteur doux : identité sous ±1, saturation douce vers ±3,5 (dérivée continue en ±1). NaN → 0, ±Inf → borne. */
const lim = (x) => {
  const a = x < 0 ? -x : x;
  if (a <= 1) return x;
  if (a !== a) return 0;
  const t = ((a > 1e4 ? 1e4 : a) - 1) * 0.4;
  const y = 1 + 2.5 * t / (1 + t);
  return x < 0 ? -y : y;
};
/** Mélangeur d'entier 32 bits (graine → graine bien dispersée pour xorshift). */
const mix32 = (x) => {
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b); x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35); return (x ^ (x >>> 16)) >>> 0;
};
/** Correction PolyBLEP (discontinuité de saut) : t = phase [0,1), dt = incrément de phase. */
const blep = (t, dt) => {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
};
/** Bruit lent interpolé (lissé en S) entre valeurs aléatoires de [−1, 1], `hz` nouvelles valeurs par seconde. */
class SlowRand {
  constructor(r, sr, hz) { this.r = r; this.sr = sr; this.ph = r(); this.a = r() * 2 - 1; this.b = r() * 2 - 1; this.inc = hz / sr; }
  setHz(hz) { this.inc = hz / this.sr; }
  next() {
    this.ph += this.inc;
    if (this.ph >= 1) { this.ph -= Math.floor(this.ph); this.a = this.b; this.b = this.r() * 2 - 1; }
    const t = this.ph, s = t * t * (3 - 2 * t);
    return this.a + (this.b - this.a) * s;
  }
}

// ---------- intégration numérique du gain en variance d'un filtre (normalisation du niveau) ----------
const GRIDS = new Map();
/** Grille logarithmique 0,1 Hz → Nyquist : cos(ω) et poids de trapèze normalisés (somme = 1 pour un filtre unité). */
function gridFor(sr) {
  let g = GRIDS.get(sr);
  if (g) return g;
  const n = 360, f0 = 0.1, f1 = sr * 0.5, fr = new Float64Array(n), c = new Float64Array(n), w = new Float64Array(n);
  for (let i = 0; i < n; i++) { fr[i] = f0 * (f1 / f0) ** (i / (n - 1)); c[i] = Math.cos(TAU * fr[i] / sr); }
  for (let i = 0; i < n; i++) {
    const lo = i === 0 ? 0 : (fr[i] + fr[i - 1]) / 2, hi = i === n - 1 ? f1 : (fr[i] + fr[i + 1]) / 2;
    w[i] = (hi - lo) / f1;
  }
  g = { n, c, w }; GRIDS.set(sr, g); return g;
}
/** Variance de sortie pour un bruit blanc de variance 1 passé dans un filtre dont |H|² = fn(cos ω). */
function varGain(sr, fn) { const g = gridFor(sr); let s = 0; for (let i = 0; i < g.n; i++) s += g.w[i] * fn(g.c[i]); return s; }

// ---------- classe de base ----------
class Base {
  constructor(sr, seed, defs, tag) {
    this.sr = sr; this.defs = defs; this.M = new Params(defs); this.p = this.M.p;
    this.rand = rng(mix32((seed >>> 0) + Math.imul(tag, 0x9e3779b1)) || 1);
    this.ids = []; this.sm = []; this.smIdx = Object.create(null); this.v = {};
    const csr = sr / CTL;
    for (const d of defs) {
      if (d.curve !== 'lin' && d.curve !== 'exp') continue;
      this.smIdx[d.id] = this.sm.length; this.ids.push(d.id); this.v[d.id] = d.def;
      this.sm.push(new Smooth(d.def, csr, d.ms || 24));
    }
    this.cnt = 0; this.fresh = true; this.g = 0; this.dg = 0; this.norm = 1; this.normT = 1; this.wc = 1; this.ws = 0;
    this.tail = 0;
  }
  /** Valeur en unités naturelles, bornée par coerce ; bon marché (aucun calcul lourd ici hormis onSet). */
  set(id, value) {
    if (!this.M.set(id, value)) return;
    const k = this.smIdx[id];
    if (k !== undefined) this.sm[k].set(this.p[id]);
    this.onSet(id);
  }
  onSet() {}
  ctl() {}
  init() {}
  clear() {}
  viz() { return null; }
  reset() { this.cnt = 0; this.fresh = true; this.clear(); }
  begin() {
    for (let i = 0; i < this.sm.length; i++) { this.sm[i].snap(this.sm[i].t); this.v[this.ids[i]] = this.sm[i].t; }
    this.norm = this.normT; this.g = dbToLin(this.p.level) * this.norm; this.dg = 0; this.fresh = false;
    this.init();
  }
  tick() {
    const sm = this.sm, ids = this.ids, v = this.v;
    for (let i = 0; i < sm.length; i++) v[ids[i]] = sm[i].next();
    this.norm += (this.normT - this.norm) * 0.08;
    this.dg = (dbToLin(v.level) * this.norm - this.g) / CTL;
    const c = 1 - v.width; this.wc = c; this.ws = Math.sqrt(Math.max(0, 1 - c * c));
    this.ctl(v);
  }
  process(inL, inR, oL, oR, n) {
    if (this.fresh) this.begin();
    let o = 0;
    while (o < n) {
      if (this.cnt <= 0) { this.tick(); this.cnt = CTL; }
      const m = Math.min(this.cnt, n - o);
      this.run(oL, oR, o, o + m);
      this.cnt -= m; o += m;
    }
  }
}
const SOURCES = {};
function reg(id, label, group, params, Ctor, ...args) {
  SOURCES[id] = { id, label, group, params, create: (sr, seed = 1) => new Ctor(sr, seed, ...args) };
}
const LEVEL = (def) => P('level', 'Niveau', -48, -6, def, { unit: 'dB', ms: 30 });
const WIDTH = (def) => P('width', 'Largeur stéréo', 0, 1, def);

// =====================================================================================================================
// 1. BRUIT BLANC : gaussien, spectre plat. Niveau, largeur, et deux coupures (graves / aigus) à l'état ouvert par défaut.
// =====================================================================================================================
const WHITE_PARAMS = [
  LEVEL(-15), WIDTH(0.6),
  P('lowcut', 'Coupure graves', 20, 2000, 20, { curve: 'exp', unit: 'Hz' }),
  P('highcut', 'Coupure aigus', 1000, 20000, 20000, { curve: 'exp', unit: 'Hz' }),
];
class White extends Base {
  constructor(sr, seed) {
    super(sr, seed, WHITE_PARAMS, 1);
    this.hpL = new Biquad(); this.hpR = new Biquad(); this.lpL = new Biquad(); this.lpR = new Biquad();
    this.fh = -1; this.fl = -1; this.normT = 1.1; // compense la perte de la coupure à 20 kHz
  }
  clear() { this.hpL.reset(); this.hpR.reset(); this.lpL.reset(); this.lpR.reset(); }
  ctl(v) {
    if (Math.abs(v.lowcut - this.fh) > this.fh * 2e-3) { this.fh = v.lowcut; this.hpL.set('hp', this.fh, 0.707, 0, this.sr); this.hpR.set('hp', this.fh, 0.707, 0, this.sr); }
    if (Math.abs(v.highcut - this.fl) > this.fl * 2e-3) { this.fl = v.highcut; this.lpL.set('lp', this.fl, 0.707, 0, this.sr); this.lpR.set('lp', this.fl, 0.707, 0, this.sr); }
  }
  run(oL, oR, a, b) {
    const rand = this.rand, wc = this.wc, ws = this.ws, dg = this.dg; let g = this.g;
    for (let i = a; i < b; i++) {
      const x = gauss(rand), y = gauss(rand);
      const l = this.lpL.process(this.hpL.process(x)), r = this.lpR.process(this.hpR.process(wc * x + ws * y));
      g += dg; oL[i] = lim(l * g); oR[i] = lim(r * g);
    }
    this.g = g;
  }
}

// =====================================================================================================================
// Bruits colorés (2, 3, 4) : bruit blanc gaussien → filtres de pente.
//  - rose  : cascade de sections pôle/zéro du 1er ordre (pôles espacés de R, zéros à pôle·R^γ) : PSD ∝ f^(−2γ), γ = 0,5 → −3 dB/oct,
//            précis (ondulation < 0,3 dB) de ≈ 20 Hz à ≈ 0,4·sr, indépendant de la fréquence d'échantillonnage ;
//  - brun  : intégrateur à fuite (−6 dB/oct, coin de fuite réglable) + bloqueur de continu : aucune dérive ;
//  - rouge : intégrateur à fuite + moitié d'intégrateur fractionnaire réglable (pente totale −7,5…−12 dB/oct, −9 par défaut).
// =====================================================================================================================
const FR_F0 = 5, FR_R = 3.1, DB_PER_GAMMA = 6.0206;
class FracDesign {
  constructor(sr) {
    this.sr = sr;
    this.n = clamp(1 + Math.floor(Math.log(0.45 * sr / FR_F0) / Math.log(FR_R)), 1, 14);
    this.g = new Float64Array(14); this.b = new Float64Array(14); this.a = new Float64Array(14); this.az = new Float64Array(14);
    this.gamma = -1;
  }
  design(gamma) {
    this.gamma = gamma; const zr = FR_R ** gamma;
    for (let i = 0; i < this.n; i++) {
      const fp = FR_F0 * FR_R ** i, ap = Math.exp(-TAU * fp / this.sr), az = Math.exp(-TAU * fp * zr / this.sr), g = (1 - ap) / (1 - az);
      this.g[i] = g; this.b[i] = -g * az; this.a[i] = ap; this.az[i] = az;
    }
  }
  /** |H|² en fonction de cos ω */
  mag2(c) {
    let m = 1;
    for (let i = 0; i < this.n; i++) { const az = this.az[i], ap = this.a[i], g = this.g[i]; m *= g * g * (1 - 2 * az * c + az * az) / (1 - 2 * ap * c + ap * ap); }
    return m;
  }
}
const frac = (d, z, x) => { for (let i = 0, n = d.n; i < n; i++) { const y = d.g[i] * x + z[i]; z[i] = d.b[i] * x + d.a[i] * y; x = y; } return x; };

const PINK_PARAMS = [
  LEVEL(-15), WIDTH(0.6),
  P('slope', 'Pente', -4.5, -1.5, -3, { unit: 'dB/oct' }),
];
const BROWN_PARAMS = [
  LEVEL(-14), WIDTH(0.6),
  P('leak', 'Fuite grave', 12, 250, 22, { curve: 'exp', unit: 'Hz' }),
  P('swell', 'Houle', 0, 1, 0),
];
const RED_PARAMS = [
  LEVEL(-14), WIDTH(0.6),
  P('slope', 'Pente', -12, -7.5, -9, { unit: 'dB/oct' }),
  P('leak', 'Fuite grave', 12, 250, 30, { curve: 'exp', unit: 'Hz' }),
];
class ColorNoise extends Base {
  constructor(sr, seed, mode) {
    super(sr, seed, mode === 'pink' ? PINK_PARAMS : mode === 'brown' ? BROWN_PARAMS : RED_PARAMS, mode === 'pink' ? 2 : mode === 'brown' ? 3 : 4);
    this.mode = mode;
    this.fd = new FracDesign(sr); this.zL = new Float64Array(14); this.zR = new Float64Array(14);
    this.dcL = new DCBlock(sr, 10); this.dcR = new DCBlock(sr, 10);
    this.yl = 0; this.yr = 0; this.rho = 0; this.rhoK = -1; this.sw = new SlowRand(this.rand, sr, 0.3);
    this.gam = -1;
    this.renorm();
  }
  gammaOf(slope) { return this.mode === 'pink' ? -slope / DB_PER_GAMMA : -slope / DB_PER_GAMMA - 1; }
  onSet(id) { if (id === 'slope' || id === 'leak') this.renorm(); }
  /** Normalise au niveau RMS visé en tenant compte du gain en variance de toute la chaîne (réglages cibles). */
  renorm() {
    const p = this.p, sr = this.sr, mode = this.mode;
    const fd = this.nd || (this.nd = new FracDesign(sr));
    if (mode !== 'brown') fd.design(this.gammaOf(p.slope));
    const rho = mode === 'pink' ? 0 : Math.exp(-TAU * p.leak / sr), r = 1 - TAU * 10 / sr;
    const v = varGain(sr, (c) => {
      let m = 1;
      if (mode !== 'pink') m *= 1 / (1 - 2 * rho * c + rho * rho);
      if (mode !== 'brown') m *= fd.mag2(c);
      if (mode !== 'pink') m *= (2 - 2 * c) / (1 - 2 * r * c + r * r);
      return m;
    });
    this.normT = 1 / Math.sqrt(Math.max(1e-12, v));
  }
  clear() { this.zL.fill(0); this.zR.fill(0); this.yl = this.yr = 0; this.dcL.reset(); this.dcR.reset(); }
  init() { this.gam = -1; this.rhoK = -1; }
  ctl(v) {
    if (this.mode !== 'brown') { const g = this.gammaOf(v.slope); if (Math.abs(g - this.gam) > 1e-4) { this.gam = g; this.fd.design(g); } }
    if (this.mode !== 'pink' && Math.abs(v.leak - this.rhoK) > 1e-3 * this.rhoK) { this.rhoK = v.leak; this.rho = Math.exp(-TAU * v.leak / this.sr); }
    this.swell = this.mode === 'brown' ? v.swell : 0;
  }
  run(oL, oR, a, b) {
    const rand = this.rand, wc = this.wc, ws = this.ws, dg = this.dg, fd = this.fd, rho = this.rho, mode = this.mode, swell = this.swell, sw = this.sw;
    const useLeak = mode !== 'pink', useFrac = mode !== 'brown';
    let g = this.g, yl = this.yl, yr = this.yr;
    for (let i = a; i < b; i++) {
      const x = gauss(rand), y = gauss(rand);
      let l = x, r = wc * x + ws * y;
      if (useLeak) { yl = l + rho * yl; yr = r + rho * yr; l = this.dcL.process(yl); r = this.dcR.process(yr); }
      if (useFrac) { l = frac(fd, this.zL, l); r = frac(fd, this.zR, r); }
      let s = 1;
      if (swell > 0) { s = 1 + swell * 0.85 * sw.next(); } else sw.next();
      g += dg; const gg = g * s; oL[i] = lim(l * gg); oR[i] = lim(r * gg);
    }
    this.g = g; this.yl = yl; this.yr = yr;
  }
}

reg('white', 'Bruit blanc', 'bruit', WHITE_PARAMS, White);
reg('pink', 'Bruit rose', 'bruit', PINK_PARAMS, ColorNoise, 'pink');
reg('brown', 'Bruit brun', 'bruit', BROWN_PARAMS, ColorNoise, 'brown');
reg('red', 'Bruit rouge', 'bruit', RED_PARAMS, ColorNoise, 'red');

// =====================================================================================================================
// 5. STATIQUE RADIO : souffle limité en bande (bande réglable, dérive d'accord) × flottement AM (fading lent + scintillement rapide)
//    + crépitements (rafales de bruit large à décroissance de 0,3–2,5 ms, Poisson) + sifflement hétérodyne occasionnel
//    (sinus qui descend vers le « battement nul » puis remonte, enveloppe en cloche, premier événement < 0,5 s).
// =====================================================================================================================
const RADIO_PARAMS = [
  LEVEL(-16), WIDTH(0.5),
  P('center', 'Fréquence d\'accord', 400, 9000, 2400, { curve: 'exp', unit: 'Hz' }),
  P('bandwidth', 'Largeur de bande', 0.3, 4, 1.6, { unit: 'oct' }),
  P('drift', 'Dérive d\'accord', 0, 1, 0.35),
  P('crackle', 'Crépitements', 0, 1, 0.45),
  P('flutter', 'Flottement AM', 0, 1, 0.4),
  P('whistle', 'Sifflement', 0, 1, 0.4),
];
const copyCoef = (d, s) => { d.b0 = s.b0; d.b1 = s.b1; d.b2 = s.b2; d.a1 = s.a1; d.a2 = s.a2; };
/** |H|² d'un biquad en fonction de cos ω */
const bqMag2 = (q, c) => {
  const c2 = 2 * c * c - 1;
  const num = q.b0 * q.b0 + q.b1 * q.b1 + q.b2 * q.b2 + 2 * (q.b0 * q.b1 + q.b1 * q.b2) * c + 2 * q.b0 * q.b2 * c2;
  const den = 1 + q.a1 * q.a1 + q.a2 * q.a2 + 2 * (q.a1 + q.a1 * q.a2) * c + 2 * q.a2 * c2;
  return num / Math.max(1e-12, den);
};
class Radio extends Base {
  constructor(sr, seed) {
    super(sr, seed, RADIO_PARAMS, 5);
    const r = this.rand, csr = sr / CTL;
    this.hpL = new Biquad(); this.lpL = new Biquad(); this.hpR = new Biquad(); this.lpR = new Biquad();
    this.tmpH = new Biquad(); this.tmpL = new Biquad();
    this.d1 = new SlowRand(r, csr, 0.45); this.d2 = new SlowRand(r, csr, 2.1);
    this.aL1 = new SlowRand(r, csr, 0.4); this.aL2 = new SlowRand(r, csr, 9); this.aR1 = new SlowRand(r, csr, 0.5); this.aR2 = new SlowRand(r, csr, 11);
    this.amL = 1; this.amR = 1; this.damL = 0; this.damR = 0;
    this.ceL = 0; this.ceR = 0; this.cdL = 0.9; this.cdR = 0.9; this.npL = 0; this.npR = 0; this.pc = 0;
    this.wLeft = 0; this.wTotal = 1; this.wGap = 0; this.wph = 0; this.winc = 0; this.wenv = 0; this.dwenv = 0; this.wfs = 2000; this.wpL = 0.7; this.wpR = 0.7;
    this.bn = 1; this.bnT = 1; this.wg = 0;
    this.renormBand(); this.wGap = (0.15 + 0.3 * r()) * sr;
  }
  onSet(id) { if (id === 'center' || id === 'bandwidth') this.renormBand(); }
  /** Normalise le niveau du souffle selon la bande (réglages cibles, hors dérive). */
  renormBand() {
    const p = this.p, h = this.tmpH, l = this.tmpL, half = 2 ** (p.bandwidth / 2);
    h.set('hp', p.center / half, 0.707, 0, this.sr); l.set('lp', p.center * half, 0.707, 0, this.sr);
    this.bnT = 1 / Math.sqrt(Math.max(1e-9, varGain(this.sr, (c) => bqMag2(h, c) * bqMag2(l, c))));
  }
  clear() {
    this.hpL.reset(); this.lpL.reset(); this.hpR.reset(); this.lpR.reset();
    this.ceL = this.ceR = this.npL = this.npR = 0; this.wLeft = 0; this.wenv = 0; this.wGap = (0.15 + 0.3 * this.rand()) * this.sr;
  }
  init() { this.bn = this.bnT; this.amL = this.amR = 1; this.damL = this.damR = 0; }
  spawnCrackle() {
    const r = this.rand, u = r(), amp = 0.35 + 3.4 * u * u * u, d = Math.exp(-1 / ((0.0003 + 0.0022 * r()) * this.sr));
    const both = r() >= this.v.width, toL = both || r() < 0.5, toR = both || !toL;
    if (toL) { this.ceL = amp; this.cdL = d; }
    if (toR) { this.ceR = amp * (1 - 0.4 * this.v.width * r()); this.cdR = d; }
  }
  ctl(v) {
    const sr = this.sr, r = this.rand;
    // accord : le centre de la bande dérive d'au plus ≈ ±1 octave
    const cx = clamp(v.center * 2 ** (v.drift * (0.8 * this.d1.next() + 0.35 * this.d2.next())), 120, sr * 0.4);
    const half = 2 ** (v.bandwidth / 2), lo = cx / half, hi = Math.min(cx * half, sr * 0.45);
    this.hpL.set('hp', lo, 0.707, 0, sr); this.lpL.set('lp', hi, 0.707, 0, sr); copyCoef(this.hpR, this.hpL); copyCoef(this.lpR, this.lpL);
    this.bn += (this.bnT - this.bn) * 0.08;
    // flottement AM : fading lent + scintillement, R en partie indépendant selon la largeur
    const f = v.flutter, w = v.width;
    const mL = 0.5 + 0.25 * this.aL1.next() + 0.25 * this.aL2.next(), mR = 0.5 + 0.25 * this.aR1.next() + 0.25 * this.aR2.next();
    const comp = 1 / (1 - 0.42 * f);
    const tL = (1 - f * (1 - mL)) * comp, tR = (1 - f * (1 - ((1 - w) * mL + w * mR))) * comp;
    this.damL = (tL - this.amL) / CTL; this.damR = (tR - this.amR) / CTL;
    this.pc = v.crackle * 55 / sr;
    // sifflement hétérodyne
    if (this.wLeft > 0) {
      this.wLeft -= CTL;
      if (this.wLeft <= 0) { this.wLeft = 0; this.wGap = (1.5 + 5 * r()) * sr; }
    } else {
      this.wGap -= CTL;
      if (this.wGap <= 0) {
        this.wTotal = (1.2 + 2.2 * r()) * sr; this.wLeft = this.wTotal; this.wfs = 1100 + 2400 * r();
        const pan = 0.5 + (r() - 0.5) * w; this.wpL = Math.cos(pan * Math.PI / 2); this.wpR = Math.sin(pan * Math.PI / 2);
      }
    }
    let envT = 0;
    if (this.wLeft > 0) {
      const u = 1 - this.wLeft / this.wTotal, s = Math.sin(Math.PI * u);
      envT = s * s * v.whistle * 1.6; this.winc = TAU * (80 + this.wfs * Math.abs(2 * u - 1) ** 1.4) / sr;
    }
    this.dwenv = (envT - this.wenv) / CTL;
  }
  run(oL, oR, a, b) {
    const rand = this.rand, wc = this.wc, ws = this.ws, dg = this.dg, pc = this.pc, bn = this.bn;
    let g = this.g, amL = this.amL, amR = this.amR, ceL = this.ceL, ceR = this.ceR, npL = this.npL, npR = this.npR, wph = this.wph, wenv = this.wenv;
    const dL = this.damL, dR = this.damR, winc = this.winc, dwenv = this.dwenv;
    for (let i = a; i < b; i++) {
      const x = gauss(rand), y = gauss(rand);
      amL += dL; amR += dR;
      let l = this.lpL.process(this.hpL.process(x)) * bn * amL, r = this.lpR.process(this.hpR.process(wc * x + ws * y)) * bn * amR;
      if (pc > 0 && rand() < pc) { this.ceL = ceL; this.ceR = ceR; this.spawnCrackle(); ceL = this.ceL; ceR = this.ceR; }
      if (ceL > 1e-4 || ceR > 1e-4) { // bruit de rafale commun, décorrélé selon la largeur
        const n1 = gauss(rand), n = wc * n1 + ws * gauss(rand);
        if (ceL > 1e-4) { l += (n1 - 0.85 * npL) * ceL; ceL *= this.cdL; } npL = n1;
        if (ceR > 1e-4) { r += (n - 0.85 * npR) * ceR; ceR *= this.cdR; } npR = n;
      }
      if (wenv > 1e-5 || dwenv > 0) { wph += winc; if (wph > TAU) wph -= TAU; const s = Math.sin(wph) * wenv; l += s * this.wpL; r += s * this.wpR; wenv += dwenv; if (wenv < 0) wenv = 0; }
      g += dg; oL[i] = lim(l * g); oR[i] = lim(r * g);
    }
    this.g = g; this.amL = amL; this.amR = amR; this.ceL = ceL; this.ceR = ceR; this.npL = npL; this.npR = npR; this.wph = wph; this.wenv = wenv;
  }
}

// =====================================================================================================================
// 6. RONFLEMENT SECTEUR : fondamentale 50 / 60 Hz + série d'harmoniques (récurrence de Tchebychev : 1 sin + 1 cos par phase),
//    arête de redresseur (√|sin| : harmoniques paires en n^-1,5), battement lent (2e jeu d'oscillateurs désaccordé de `beating` Hz,
//    R battant à un rythme légèrement différent), instabilité du secteur (fréquence ±0,4 %, affaissement d'amplitude).
// =====================================================================================================================
const HUM_PARAMS = [
  LEVEL(-16), WIDTH(0.5),
  PCHOICE('mains', 'Secteur', ['50 Hz', '60 Hz'], 0),
  P('harmonics', 'Harmoniques', 0, 1, 0.5),
  P('buzz', 'Bourdonnement (redresseur)', 0, 1, 0.25),
  P('beating', 'Battement', 0, 2.5, 0.4, { unit: 'Hz' }),
  P('drift', 'Instabilité du secteur', 0, 1, 0.25),
];
const HUM_N = 12, BZ_MEAN = 0.7627;
class Hum extends Base {
  constructor(sr, seed) {
    super(sr, seed, HUM_PARAMS, 6);
    const r = this.rand;
    this.shape = new Float64Array(HUM_N + 1); this.hw = new Float64Array(HUM_N + 1);
    for (let n = 2; n <= HUM_N; n++) this.shape[n] = (n % 2 ? 1 : 0.55) / n ** 0.8;
    this.nh = HUM_N; this.bz = 0; this.f = 50; this.pa = r() * TAU; this.pbL = this.pa; this.pbR = this.pa; this.off = 0;
    this.dA = 0; this.dBL = 0; this.dBR = 0; this.sag = 1; this.dsag = 0;
    this.s1 = new SlowRand(r, sr / CTL, 0.23); this.s2 = new SlowRand(r, sr / CTL, 0.17);
    this.normT = 1.55;
  }
  clear() { this.pbL = this.pbR = this.pa; }
  init() { this.f = this.p.mains ? 60 : 50; this.pbL = this.pbR = this.pa; this.sag = 1; this.dsag = 0; }
  wave(phi) {
    const s = Math.sin(phi), c2 = 2 * Math.cos(phi), hw = this.hw;
    let sp = 0, sc = s, acc = s;
    for (let n = 2, N = this.nh; n <= N; n++) { const sn = c2 * sc - sp; acc += hw[n] * sn; sp = sc; sc = sn; }
    return acc + this.bz * (Math.sqrt(s < 0 ? -s : s) - BZ_MEAN);
  }
  ctl(v) {
    const sr = this.sr, tf = this.p.mains ? 60 : 50;
    this.f += (tf - this.f) * 0.03;
    this.nh = Math.max(1, Math.min(HUM_N, Math.floor(0.45 * sr / this.f)));
    let pw = 1;
    for (let n = 2; n <= HUM_N; n++) { const a = n <= this.nh ? v.harmonics * this.shape[n] : 0; this.hw[n] = a; pw += a * a; }
    this.bz = v.buzz * 2.4;
    const bzPow = this.bz * this.bz * 0.055;
    this.normT = 1.5 / Math.sqrt(0.5 * pw + bzPow);
    const fa = this.f * (1 + 0.004 * v.drift * this.s1.next());
    this.dA = TAU * fa / sr; this.dBL = TAU * (fa + v.beating) / sr; this.dBR = TAU * (fa + v.beating * (1 + 0.4 * v.width)) / sr;
    this.off = v.width * Math.PI * 0.5;
    const st = 1 - 0.25 * v.drift * (0.5 + 0.5 * this.s2.next()); this.dsag = (st - this.sag) / CTL;
  }
  run(oL, oR, a, b) {
    const dg = this.dg, dA = this.dA, dBL = this.dBL, dBR = this.dBR, off = this.off;
    let g = this.g, pa = this.pa, pbL = this.pbL, pbR = this.pbR, sg = this.sag;
    for (let i = a; i < b; i++) {
      pa += dA; pbL += dBL; pbR += dBR;
      if (pa > TAU) pa -= TAU; if (pbL > TAU) pbL -= TAU; if (pbR > TAU) pbR -= TAU;
      const l = 0.5 * (this.wave(pa) + this.wave(pbL)), r = 0.5 * (this.wave(pa + off) + this.wave(pbR + off));
      sg += this.dsag; g += dg; const gg = g * sg;
      oL[i] = lim(l * gg); oR[i] = lim(r * gg);
    }
    this.g = g; this.pa = pa; this.pbL = pbL; this.pbR = pbR; this.sag = sg;
  }
}

reg('radiostatic', 'Statique radio', 'texture', RADIO_PARAMS, Radio);
reg('hum', 'Ronflement secteur', 'tonal', HUM_PARAMS, Hum);

// =====================================================================================================================
// 7. OSCILLATEURS ANALOGIQUES : pile de 1 à 7 voix désaccordées (dent de scie / carré / triangle / sinus), PolyBLEP sur les arêtes,
//    largeur d'impulsion appliquée à TOUTES les formes par déformation de phase (carré = vrai PWM, dent de scie asymétrique, etc.),
//    sous-oscillateur sinus à l'octave inférieure, dérive analogique de ±1,5 cent par voix, voix réparties dans le champ stéréo.
//    Changement de forme d'onde : fondu enchaîné de 12 ms (pas de clic). Hauteur en Hz (l'interface peut l'afficher en note).
// =====================================================================================================================
const ANALOG_PARAMS = [
  LEVEL(-15), WIDTH(0.7),
  PCHOICE('wave', 'Forme d\'onde', ['Dent de scie', 'Carré', 'Triangle', 'Sinus'], 0),
  P('voices', 'Voix', 1, 7, 3, { curve: 'int' }),
  P('detune', 'Désaccord', 0, 60, 14, { unit: 'cents' }),
  P('pitch', 'Hauteur', 20, 2000, 110, { curve: 'exp', unit: 'Hz', hint: 'note' }),
  P('pw', 'Largeur d\'impulsion', 0.05, 0.95, 0.5),
  P('sub', 'Sous-oscillateur', 0, 1, 0.3),
];
const SQ3 = Math.sqrt(3), SQ2 = Math.sqrt(2);
/** Une période d'oscillateur, RMS ≈ 1 à pw = 0,5. ph ∈ [0,1), dt = incrément de phase, pw = largeur (déformation de phase). */
function oscShape(w, ph, dt, pw) {
  const pp = ph < pw ? 0.5 * ph / pw : 0.5 + 0.5 * (ph - pw) / (1 - pw);
  if (w === 0) return (2 * pp - 1 - blep(ph, dt)) * SQ3;
  if (w === 1) { let t = ph - pw; if (t < 0) t += 1; return (ph < pw ? 1 : -1) + blep(ph, dt) - blep(t, dt); }
  if (w === 2) return (4 * Math.abs(pp - 0.5) - 1) * SQ3;
  return Math.sin(TAU * pp) * SQ2;
}
const VOICE_K = [0, -1, 1, -2, 2, -3, 3];
class Analog extends Base {
  constructor(sr, seed) {
    super(sr, seed, ANALOG_PARAMS, 7);
    const r = this.rand, csr = sr / CTL;
    this.ph = new Float64Array(7); this.dt = new Float64Array(7); this.vg = new Float64Array(7);
    this.aL = new Float64Array(7); this.aR = new Float64Array(7); this.daL = new Float64Array(7); this.daR = new Float64Array(7);
    this.slop = []; for (let i = 0; i < 7; i++) { this.ph[i] = r(); this.slop.push(new SlowRand(r, csr, 0.2 + 0.5 * r())); }
    this.unit = 0; this.sp = r() * TAU; this.sinc = 0; this.sa = 0; this.dsa = 0;
    this.wv = 0; this.wOld = 0; this.xf = 1; this.pw = 0.5;
    this.normT = 1.0;
  }
  clear() { this.vg.fill(0); this.aL.fill(0); this.aR.fill(0); this.daL.fill(0); this.daR.fill(0); this.xf = 1; }
  init() {
    const V = this.p.voices; for (let i = 0; i < 7; i++) this.vg[i] = i < V ? 1 : 0;
    this.unit = V > 1 ? this.p.detune / Math.ceil((V - 1) / 2) : 0; this.wv = this.wOld = this.p.wave; this.xf = 1;
    this.sub0 = true; this.settle = true;
  }
  ctl(v) {
    const V = this.p.voices, sr = this.sr, maxK = Math.ceil((V - 1) / 2);
    const unitT = maxK ? v.detune / maxK : 0; this.unit += (unitT - this.unit) * 0.15;
    if (this.p.wave !== this.wv) { this.wOld = this.wv; this.wv = this.p.wave; this.xf = 0; }
    let sum = 0;
    for (let i = 0; i < 7; i++) { this.vg[i] += ((i < V ? 1 : 0) - this.vg[i]) * 0.12; sum += this.vg[i] * this.vg[i]; }
    const nv = 1 / Math.sqrt(Math.max(0.05, sum));
    for (let i = 0; i < 7; i++) {
      const k = VOICE_K[i], x = maxK ? clamp(k / maxK, -1, 1) * v.width : 0, ang = (x + 1) * Math.PI / 4;
      const tl = this.vg[i] * nv * Math.cos(ang) * SQ2, tr = this.vg[i] * nv * Math.sin(ang) * SQ2;
      if (this.settle) { this.aL[i] = tl; this.aR[i] = tr; this.daL[i] = this.daR[i] = 0; }
      else if (i >= V && this.vg[i] < 1e-3 && this.aL[i] < 1e-3 && this.aR[i] < 1e-3) { this.vg[i] = 0; this.aL[i] = this.aR[i] = this.daL[i] = this.daR[i] = 0; } // voix éteinte : on la saute
      else { this.daL[i] = (tl - this.aL[i]) / CTL; this.daR[i] = (tr - this.aR[i]) / CTL; }
      this.dt[i] = clamp(v.pitch * 2 ** ((k * this.unit + this.slop[i].next() * 1.5) / 1200) / sr, 1e-6, 0.45);
    }
    this.pw = v.pw; this.sinc = TAU * 0.5 * v.pitch / sr;
    const sa = v.sub * 0.8; if (this.settle) { this.sa = sa; this.dsa = 0; } else this.dsa = (sa - this.sa) / CTL;
    this.settle = false;
  }
  run(oL, oR, a, b) {
    const dg = this.dg, ph = this.ph, dt = this.dt, aL = this.aL, aR = this.aR, daL = this.daL, daR = this.daR, pw = this.pw, dsa = this.dsa;
    let g = this.g, sp = this.sp, sa = this.sa, xf = this.xf; const sinc = this.sinc, wv = this.wv, wo = this.wOld, dxf = 1 / (0.012 * this.sr);
    for (let i = a; i < b; i++) {
      let l = 0, r = 0;
      for (let k = 0; k < 7; k++) {
        let al = aL[k], ar = aR[k];
        const dl = daL[k], dr = daR[k];
        if (al === 0 && ar === 0 && dl === 0 && dr === 0) continue;
        let p = ph[k] + dt[k]; if (p >= 1) p -= 1; ph[k] = p;
        let s = oscShape(wv, p, dt[k], pw);
        if (xf < 1) s = s * xf + oscShape(wo, p, dt[k], pw) * (1 - xf);
        aL[k] = al += dl; aR[k] = ar += dr;
        l += s * al; r += s * ar;
      }
      sp += sinc; if (sp > TAU) sp -= TAU; sa += dsa;
      const sb = Math.sin(sp) * sa; l += sb; r += sb;
      if (xf < 1) { xf += dxf; if (xf > 1) xf = 1; }
      g += dg; oL[i] = lim(l * g); oR[i] = lim(r * g);
    }
    this.g = g; this.sp = sp; this.sa = sa; this.xf = xf;
  }
}

// =====================================================================================================================
// 8. OSCILLATEURS INSTABLES : dent de scie (PolyBLEP) + impulsion (PWM) + sous-triangle, dont la hauteur marche au hasard
//    (dérive lente ±3,6 demi-tons, instabilité rapide 6–13 Hz), plus des événements aléatoires (Poisson, `glitch` /s) :
//    synchro dure forcée (40–260 ms), saut de hauteur (±1…9 demi-tons, 30–200 ms), décrochage d'amplitude (8–60 ms) et
//    changement brutal de rapport d'accord ; chaque événement creuse l'amplitude (affaissement `sag`, retour en ≈ 0,25 s).
// =====================================================================================================================
const UNSTABLE_PARAMS = [
  LEVEL(-16), WIDTH(0.5),
  P('pitch', 'Hauteur de base', 30, 1000, 140, { curve: 'exp', unit: 'Hz' }),
  P('drift', 'Dérive', 0, 1, 0.5),
  P('instability', 'Instabilité', 0, 1, 0.45),
  P('glitch', 'Taux de glitchs', 0, 6, 0.9, { unit: '/s' }),
  P('sag', 'Affaissement', 0, 1, 0.4),
];
const RATIOS = [0.5, 0.75, 1.5, 2, 3.01];
class Unstable extends Base {
  constructor(sr, seed) {
    super(sr, seed, UNSTABLE_PARAMS, 8);
    const r = this.rand, csr = sr / CTL;
    this.w1 = new SlowRand(r, csr, 0.35); this.w2 = new SlowRand(r, csr, 0.11); this.w3 = new SlowRand(r, csr, 6.5); this.w4 = new SlowRand(r, csr, 13);
    this.w5 = new SlowRand(r, csr, 0.22); this.wp = new SlowRand(r, csr, 1.7); this.wr = new SlowRand(r, csr, 0.8); this.wd = new SlowRand(r, csr, 0.6);
    this.paL = r(); this.pbL = r(); this.psL = r(); this.paR = this.paL; this.pbR = this.pbL; this.psR = this.psL;
    this.dAL = 0; this.dBL = 0; this.dSL = 0; this.dAR = 0; this.dBR = 0; this.dSR = 0; this.pwB = 0.5;
    this.evType = 0; this.evLeft = 0; this.jumpT = 0; this.jumpC = 0; this.duckT = 1; this.duckC = 1; this.ratioT = 1.003; this.ratioC = 1.003; this.dip = 0;
    this.sg = 1; this.dsg = 0; this.sync = false; this.fNow = 140;
    this.normT = 2.28;
  }
  clear() { this.evType = 0; this.evLeft = 0; this.jumpT = this.jumpC = 0; this.duckT = this.duckC = 1; this.dip = 0; this.ratioT = this.ratioC = 1.003; }
  init() { this.sg = 1; this.dsg = 0; this.first = true; }
  ctl(v) {
    const sr = this.sr, r = this.rand;
    if (this.evLeft > 0) { this.evLeft -= CTL; if (this.evLeft <= 0) { this.evType = 0; this.jumpT = 0; this.duckT = 1; this.ratioT = 1.003; this.sync = false; } }
    if (this.evType === 0 && v.glitch > 0 && r() < v.glitch * CTL / sr) {
      const u = r();
      if (u < 0.3) { this.evType = 1; this.evLeft = (0.04 + 0.22 * r()) * sr; this.ratioT = 1.3 + 3.2 * r(); this.sync = true; }
      else if (u < 0.58) { this.evType = 2; this.evLeft = (0.03 + 0.17 * r()) * sr; this.jumpT = (r() < 0.5 ? -1 : 1) * (1 + 8 * r()); }
      else if (u < 0.8) { this.evType = 3; this.evLeft = (0.008 + 0.052 * r()) * sr; this.duckT = 0; }
      else { this.evType = 4; this.evLeft = (0.1 + 0.5 * r()) * sr; this.ratioT = RATIOS[Math.floor(r() * 5)]; }
      this.dip = 1;
    }
    this.jumpC += (this.jumpT - this.jumpC) * (this.jumpT !== 0 ? 0.35 : 0.1);
    this.duckC += (this.duckT - this.duckC) * 0.4;
    this.ratioC += (this.ratioT - this.ratioC) * 0.4; this.dip *= 0.998;
    const semi = v.drift * (2.6 * this.w1.next() + 1.0 * this.w2.next()) + v.instability * (0.55 * this.w3.next() + 0.22 * this.w4.next()) + this.jumpC;
    const fL = v.pitch * 2 ** (semi / 12), fR = fL * 2 ** (v.width * 0.25 * this.wr.next() / 12);
    this.fNow = fL;
    const det = 1 + 0.02 * v.drift * this.wd.next();
    this.dAL = clamp(fL / sr, 1e-6, 0.4); this.dAR = clamp(fR / sr, 1e-6, 0.4);
    this.dBL = clamp(this.dAL * this.ratioC * det, 1e-6, 0.45); this.dBR = clamp(this.dAR * this.ratioC * det, 1e-6, 0.45);
    this.dSL = this.dAL * 0.5; this.dSR = this.dAR * 0.5;
    this.pwB = clamp(0.5 + 0.42 * v.instability * this.wp.next(), 0.08, 0.92);
    const sgT = (1 - v.sag * (0.5 * (0.5 + 0.5 * this.w5.next()) + 0.45 * this.dip)) * this.duckC;
    if (this.first) { this.sg = sgT; this.dsg = 0; this.first = false; } else this.dsg = (sgT - this.sg) / CTL;
  }
  run(oL, oR, a, b) {
    const dg = this.dg, dsg = this.dsg, pw = this.pwB, sync = this.sync;
    const dAL = this.dAL, dBL = this.dBL, dSL = this.dSL, dAR = this.dAR, dBR = this.dBR, dSR = this.dSR;
    let g = this.g, sg = this.sg, paL = this.paL, pbL = this.pbL, psL = this.psL, paR = this.paR, pbR = this.pbR, psR = this.psR;
    for (let i = a; i < b; i++) {
      paL += dAL; if (paL >= 1) { paL -= 1; if (sync) pbL = paL * dBL / dAL; }
      pbL += dBL; if (pbL >= 1) pbL -= 1;
      psL += dSL; if (psL >= 1) psL -= 1;
      paR += dAR; if (paR >= 1) { paR -= 1; if (sync) pbR = paR * dBR / dAR; }
      pbR += dBR; if (pbR >= 1) pbR -= 1;
      psR += dSR; if (psR >= 1) psR -= 1;
      let tl = pbL - pw; if (tl < 0) tl += 1; let tr = pbR - pw; if (tr < 0) tr += 1;
      const l = (2 * paL - 1 - blep(paL, dAL)) * 0.62 + ((pbL < pw ? 1 : -1) + blep(pbL, dBL) - blep(tl, dBL)) * 0.38 + (4 * Math.abs(psL - 0.5) - 1) * 0.45;
      const r = (2 * paR - 1 - blep(paR, dAR)) * 0.62 + ((pbR < pw ? 1 : -1) + blep(pbR, dBR) - blep(tr, dBR)) * 0.38 + (4 * Math.abs(psR - 0.5) - 1) * 0.45;
      sg += dsg; g += dg; const gg = g * sg; oL[i] = lim(l * gg); oR[i] = lim(r * gg);
    }
    this.g = g; this.sg = sg; this.paL = paL; this.pbL = pbL; this.psL = psL; this.paR = paR; this.pbR = pbR; this.psR = psR;
  }
  viz() { return { freq: this.fNow, event: this.evType, gain: this.sg }; }
}

reg('analog', 'Oscillateurs analogiques', 'tonal', ANALOG_PARAMS, Analog);
reg('unstable', 'Oscillateurs instables', 'tonal', UNSTABLE_PARAMS, Unstable);

// =====================================================================================================================
// 9. LARSEN (source de boucle résonante) : ligne à retard accordée (Hermite) → passe-bas de brillance → écrêteur tanh (gain de boucle
//    G = 0,9…4, borne dure ±1 À L'INTÉRIEUR de la boucle) → bloqueur de continu → retour. Amorcée par une salve de bruit puis
//    entretenue par une injection de bruit infime ; CAG lente en sortie (niveau constant de « bruit accordé » à « hurlement »),
//    puis saturation de sortie réglable. Le retard est compensé de la phase des filtres : la boucle chante à `freq`.
// =====================================================================================================================
const FEEDBACK_PARAMS = [
  LEVEL(-16), WIDTH(0.5),
  P('freq', 'Fréquence de boucle', 40, 2000, 196, { curve: 'exp', unit: 'Hz', hint: 'note' }),
  P('resonance', 'Résonance (gain de boucle)', 0, 1, 0.5),
  P('drive', 'Saturation de sortie', 0.6, 10, 2.2, { curve: 'exp' }),
  P('drift', 'Dérive', 0, 1, 0.3),
  P('bright', 'Brillance', 0, 1, 0.5),
];
class Feedback extends Base {
  constructor(sr, seed) {
    super(sr, seed, FEEDBACK_PARAMS, 9);
    const r = this.rand, csr = sr / CTL, maxd = Math.ceil(sr / 40) + 8;
    this.maxd = maxd; this.dlL = new DelayLine(maxd); this.dlR = new DelayLine(maxd);
    this.dcL = new DCBlock(sr, 20); this.dcR = new DCBlock(sr, 20);
    this.lpL = 0; this.lpR = 0; this.agL = 0.05; this.agR = 0.05; this.ag = 1 - Math.exp(-1 / (0.15 * sr));
    this.dL = 200; this.dR = 200; this.ddL = 0; this.ddR = 0; this.aLP = 0.5; this.G = 1; this.drv = 1; this.cmp = 1; this.drvK = -1; this.mk = 1;
    this.s1 = new SlowRand(r, csr, 0.31); this.s2 = new SlowRand(r, csr, 1.7); this.s3 = new SlowRand(r, csr, 0.5);
    this.amp = 0; this.fNow = 196; this.settle = true;
    this.normT = 1.5;
  }
  clear() { this.dlL.reset(); this.dlR.reset(); this.dcL.reset(); this.dcR.reset(); this.lpL = this.lpR = 0; this.agL = this.agR = 0.05; }
  init() {
    for (let i = 0; i < this.dlL.n; i++) { const x = (this.rand() * 2 - 1) * 0.35; this.dlL.buf[i] = x; this.dlR.buf[i] = x; } // graine de bruit (identique : largeur 0 = mono)
    this.settle = true; this.drvK = -1;
  }
  /** Retard de ligne (échantillons) qui fait chanter la boucle à f malgré la phase du passe-bas (q = 1 − a) et du bloqueur de continu. */
  delayFor(f, q) {
    const w = TAU * f / this.sr, ph = Math.atan2(q * Math.sin(w), 1 - q * Math.cos(w)), lead = Math.atan(20 / f);
    return clamp(this.sr / f - (ph - lead) / w, 2, this.maxd - 4);
  }
  ctl(v) {
    const sr = this.sr;
    const fL = clamp(v.freq * 2 ** (v.drift * 1.5 * (0.5 * this.s1.next() + 0.3 * this.s2.next()) / 12), 20, sr * 0.4);
    const fR = clamp(fL * (1 + v.width * 0.004) * 2 ** (v.drift * v.width * 0.3 * this.s3.next() / 12), 20, sr * 0.4);
    this.fNow = fL;
    const fc = Math.min(sr * 0.45, 500 * 2 ** (5.3 * v.bright)), a = 1 - Math.exp(-TAU * fc / sr), q = 1 - a;
    this.aLP = a; this.G = 0.9 + 3.1 * v.resonance * v.resonance;
    // compensation du filtre à f : module (gain de makeup) et phase (retard), pour que la boucle chante à la fréquence demandée
    const wL = TAU * fL / sr, cs = Math.cos(wL), mag = a / Math.sqrt(1 - 2 * q * cs + q * q);
    this.mk = 1 / Math.max(0.05, mag);
    const dL = this.delayFor(fL, q), dR = this.delayFor(fR, q);
    if (this.settle) { this.dL = dL; this.dR = dR; this.ddL = this.ddR = 0; this.settle = false; } else { this.ddL = (dL - this.dL) / CTL; this.ddR = (dR - this.dR) / CTL; }
    if (Math.abs(v.drive - this.drvK) > 1e-3 * this.drvK) {
      this.drvK = v.drive; this.drv = v.drive; let s = 0;
      for (let i = 0; i < 16; i++) { const t = Math.tanh(v.drive * 0.707 * Math.sin(TAU * (i + 0.5) / 16)); s += t * t; }
      this.cmp = 0.62 / Math.sqrt(Math.max(1e-6, s / 16));
    }
  }
  run(oL, oR, a, b) {
    const rand = this.rand, wc = this.wc, ws = this.ws, dg = this.dg, aLP = this.aLP, G = this.G * this.mk, drv = this.drv, cmp = this.cmp, ag = this.ag, ddL = this.ddL, ddR = this.ddR;
    const inj = 0.004, dlL = this.dlL, dlR = this.dlR;
    let g = this.g, dL = this.dL, dR = this.dR, lpL = this.lpL, lpR = this.lpR, agL = this.agL, agR = this.agR;
    for (let i = a; i < b; i++) {
      const nA = gauss(rand), nB = gauss(rand);
      dL += ddL; dR += ddR;
      lpL += aLP * (dlL.readHermite(dL) - lpL); lpR += aLP * (dlR.readHermite(dR) - lpR);
      const fL = this.dcL.process(Math.tanh(G * lpL)), fR = this.dcR.process(Math.tanh(G * lpR));
      dlL.write(fL + inj * nA); dlR.write(fR + inj * (wc * nA + ws * nB));
      agL += ag * (fL * fL - agL); agR += ag * (fR * fR - agR);
      const yl = Math.tanh(drv * 0.5 * fL / Math.sqrt(agL + 1e-8)) * cmp, yr = Math.tanh(drv * 0.5 * fR / Math.sqrt(agR + 1e-8)) * cmp;
      g += dg; oL[i] = lim(yl * g); oR[i] = lim(yr * g);
    }
    this.g = g; this.dL = dL; this.dR = dR; this.lpL = lpL; this.lpR = lpR; this.agL = agL; this.agR = agR; this.amp = Math.sqrt(agL);
  }
  viz() { return { freq: this.fNow, amp: this.amp, gain: this.G }; }
}

// =====================================================================================================================
// 10. MÉTAL : banc modal de 14 partiels inharmoniques (résonateurs à 2 pôles), excités par des frappes de Poisson (salves de bruit
//     de ≈ 3 échantillons, amplitude et position stéréo aléatoires). Rapport k^(1+0,6·inh)·(1 ± 0,16·inh) ; amortissement
//     croissant avec le rang ; R accordé légèrement plus haut selon la largeur (battements). Première frappe garantie à 10 ms.
// =====================================================================================================================
const METAL_PARAMS = [
  LEVEL(-16), WIDTH(0.6),
  P('pitch', 'Hauteur', 50, 2000, 210, { curve: 'exp', unit: 'Hz', hint: 'note' }),
  P('inharm', 'Inharmonicité', 0, 1, 0.6),
  P('decay', 'Durée de résonance', 0.15, 10, 2.2, { curve: 'exp', unit: 's' }),
  P('bright', 'Brillance', 0, 1, 0.55),
  P('rate', 'Cadence des frappes', 0.2, 20, 2.5, { curve: 'exp', unit: '/s' }),
];
const MN = 14;
class Metal extends Base {
  constructor(sr, seed) {
    super(sr, seed, METAL_PARAMS, 10);
    const r = this.rand;
    this.u = new Float64Array(MN + 1); for (let k = 1; k <= MN; k++) this.u[k] = r() * 2 - 1;
    const A = () => new Float64Array(MN);
    this.c1L = A(); this.c2L = A(); this.gL = A(); this.c1R = A(); this.c2R = A(); this.gR = A();
    this.y1L = A(); this.y2L = A(); this.y1R = A(); this.y2R = A();
    this.key = [-1, -1, -1, -1]; this.ex = 0; this.hitIn = 0; this.pl = 1; this.pr = 1; this.pr0 = 0; this.suma2 = 1;
    this.normT = 1;
  }
  clear() { this.y1L.fill(0); this.y2L.fill(0); this.y1R.fill(0); this.y2R.fill(0); this.ex = 0; }
  init() { this.hitIn = Math.round(0.01 * this.sr); this.key[0] = -1; }
  coefs(v) {
    const sr = this.sr, tilt = 2.4 - 2.2 * v.bright, inh = v.inharm; let s2 = 0;
    for (let k = 1; k <= MN; k++) {
      const ratio = k ** (1 + 0.6 * inh) * (1 + 0.16 * inh * this.u[k]), fL = v.pitch * ratio, fR = fL * (1 + v.width * 0.004 * (1 + this.u[k]));
      const amp = fR < 0.45 * sr ? k ** -tilt : 0, t60 = Math.max(0.02, v.decay * k ** -0.5), r = Math.exp(-6.9078 / (t60 * sr)), gq = amp * Math.sqrt(1 - r * r) * SQ2;
      const thL = TAU * fL / sr, thR = TAU * Math.min(fR, 0.49 * sr) / sr, i = k - 1;
      this.c1L[i] = 2 * r * Math.cos(thL); this.c2L[i] = -r * r; this.gL[i] = gq * Math.sin(thL);
      this.c1R[i] = 2 * r * Math.cos(thR); this.c2R[i] = -r * r; this.gR[i] = gq * Math.sin(thR);
      s2 += amp * amp;
    }
    this.suma2 = s2;
  }
  ctl(v) {
    const k = this.key;
    if (k[0] !== v.pitch || k[1] !== v.inharm || k[2] !== v.decay || k[3] !== v.bright + 7 * v.width) { k[0] = v.pitch; k[1] = v.inharm; k[2] = v.decay; k[3] = v.bright + 7 * v.width; this.coefs(v); }
    this.prate = v.rate / this.sr;
    const P0 = this.prate * 0.59 * this.suma2;
    this.normT = 1.75 / Math.sqrt(Math.max(P0, 1.2e-4));
    for (let i = 0; i < MN; i++) { // anti-dénormalisés
      if (this.y1L[i] < 1e-18 && this.y1L[i] > -1e-18) this.y1L[i] = 0; if (this.y2L[i] < 1e-18 && this.y2L[i] > -1e-18) this.y2L[i] = 0;
      if (this.y1R[i] < 1e-18 && this.y1R[i] > -1e-18) this.y1R[i] = 0; if (this.y2R[i] < 1e-18 && this.y2R[i] > -1e-18) this.y2R[i] = 0;
    }
  }
  run(oL, oR, a, b) {
    const rand = this.rand, dg = this.dg, prate = this.prate, c1L = this.c1L, c2L = this.c2L, gL = this.gL, c1R = this.c1R, c2R = this.c2R, gR = this.gR;
    const y1L = this.y1L, y2L = this.y2L, y1R = this.y1R, y2R = this.y2R, width = this.v.width;
    let g = this.g, ex = this.ex, hitIn = this.hitIn;
    for (let i = a; i < b; i++) {
      let hit = false;
      if (hitIn > 0) { if (--hitIn === 0) hit = true; } else if (rand() < prate) hit = true;
      if (hit) { const u = rand(); ex = 0.25 + 0.75 * u * u; const p = 0.5 + (rand() - 0.5) * width; this.pl = Math.cos(p * Math.PI / 2) * SQ2; this.pr = Math.sin(p * Math.PI / 2) * SQ2; }
      let e = 0; if (ex > 1e-3) { e = gauss(rand) * ex; ex *= 0.7; }
      const eL = e * this.pl, eR = e * this.pr; let l = 0, r = 0;
      for (let k = 0; k < MN; k++) {
        const yl = gL[k] * eL + c1L[k] * y1L[k] + c2L[k] * y2L[k]; y2L[k] = y1L[k]; y1L[k] = yl; l += yl;
        const yr = gR[k] * eR + c1R[k] * y1R[k] + c2R[k] * y2R[k]; y2R[k] = y1R[k]; y1R[k] = yr; r += yr;
      }
      g += dg; oL[i] = lim(l * g); oR[i] = lim(r * g);
    }
    this.g = g; this.ex = ex; this.hitIn = hitIn;
  }
}

// =====================================================================================================================
// 11. DRONE INDUSTRIEL : amas de 3 dents de scie + 2 impulsions (PWM) désaccordées (PolyBLEP) + bruit grave → filtre passe-bas
//     résonant (Q 2,2) dont la coupure oscille lentement → saturation tanh légère (le « grain » règle à la fois le bruit et la
//     saturation). `movement` : profondeur du balayage de filtre, du PWM et du désaccord ; R a ses propres modulations lentes.
// =====================================================================================================================
const INDUSTRIAL_PARAMS = [
  LEVEL(-15), WIDTH(0.7),
  P('pitch', 'Hauteur', 25, 400, 55, { curve: 'exp', unit: 'Hz', hint: 'note' }),
  P('detune', 'Désaccord', 0, 80, 22, { unit: 'cents' }),
  P('grit', 'Grain (bruit + saturation)', 0, 1, 0.45),
  P('filter', 'Filtre', 120, 9000, 1100, { curve: 'exp', unit: 'Hz' }),
  P('movement', 'Mouvement', 0, 1, 0.4),
];
const IND_OFF = [-1, 1, 0, -0.5, 0.5], IND_AMP = [0.42, 0.42, 0.42, 0.28, 0.28], IND_WD = [1, -1, 0.6, -0.5, 0.8];
class Industrial extends Base {
  constructor(sr, seed) {
    super(sr, seed, INDUSTRIAL_PARAMS, 11);
    const r = this.rand, csr = sr / CTL;
    this.phL = new Float64Array(5); this.phR = new Float64Array(5); this.dt = new Float64Array(5);
    for (let k = 0; k < 5; k++) { this.phL[k] = r(); this.phR[k] = this.phL[k]; }
    this.lfL = new SlowRand(r, csr, 0.09); this.lfR = new SlowRand(r, csr, 0.11); this.pwL = new SlowRand(r, csr, 0.4); this.pwR = new SlowRand(r, csr, 0.33); this.ld = new SlowRand(r, csr, 0.17);
    this.fL = new Biquad(); this.fR = new Biquad(); this.nL = 0; this.nR = 0; this.pws = new Float64Array([0.5, 0.5, 0.5, 0.5]);
    this.dr = 1; this.cmp = 1; this.gn = 0;
    this.normT = 1.08;
  }
  clear() { this.fL.reset(); this.fR.reset(); this.nL = this.nR = 0; }
  ctl(v) {
    const sr = this.sr, cents = v.detune * (1 + 0.25 * v.movement * this.ld.next());
    for (let k = 0; k < 5; k++) this.dt[k] = clamp(v.pitch * 2 ** (IND_OFF[k] * cents / 1200) / sr, 1e-6, 0.45);
    const mv = v.movement, l1 = this.lfL.next(), fc1 = clamp(v.filter * 2 ** (mv * 1.3 * l1), 40, sr * 0.42), fc2 = clamp(v.filter * 2 ** (mv * 1.3 * ((1 - v.width) * l1 + v.width * this.lfR.next())), 40, sr * 0.42);
    this.fL.set('lp', fc1, 2.2, 0, sr); this.fR.set('lp', fc2, 2.2, 0, sr);
    const a = this.pwL.next(), b = this.pwR.next();
    const pws = this.pws; pws[0] = 0.5 + 0.38 * mv * a; pws[1] = 0.5 - 0.38 * mv * a; const bm = (1 - v.width) * a + v.width * b; pws[2] = 0.5 + 0.38 * mv * bm; pws[3] = 0.5 - 0.38 * mv * bm;
    this.gn = v.grit * 0.9; this.dr = 0.8 + 3.2 * v.grit; this.cmp = 0.95 / (0.55 + 0.4 * v.grit);
  }
  run(oL, oR, a, b) {
    const rand = this.rand, wc = this.wc, ws = this.ws, dg = this.dg, dt = this.dt, phL = this.phL, phR = this.phR, gn = this.gn, dr = this.dr, cmp = this.cmp, wdt = this.v.width * 0.006;
    const pws = this.pws;
    let g = this.g, nL = this.nL, nR = this.nR;
    for (let i = a; i < b; i++) {
      let l = 0, r = 0;
      for (let k = 0; k < 5; k++) {
        const d = dt[k], dr_ = d * (1 + wdt * IND_WD[k]); let p = phL[k] + d; if (p >= 1) p -= 1; phL[k] = p; let q = phR[k] + dr_; if (q >= 1) q -= 1; phR[k] = q;
        if (k < 3) { l += (2 * p - 1 - blep(p, d)) * IND_AMP[k]; r += (2 * q - 1 - blep(q, dr_)) * IND_AMP[k]; }
        else {
          const wl = pws[k - 3], wr = pws[k - 1]; let tl = p - wl, tr = q - wr; if (tl < 0) tl += 1; if (tr < 0) tr += 1;
          l += ((p < wl ? 1 : -1) + blep(p, d) - blep(tl, d)) * IND_AMP[k]; r += ((q < wr ? 1 : -1) + blep(q, dr_) - blep(tr, dr_)) * IND_AMP[k];
        }
      }
      const x = gauss(rand), y = gauss(rand);
      nL += 0.12 * (x - nL); nR += 0.12 * ((wc * x + ws * y) - nR);
      l += gn * nL * 1.6; r += gn * nR * 1.6;
      const fl = Math.tanh(dr * this.fL.process(l)) * cmp, fr = Math.tanh(dr * this.fR.process(r)) * cmp;
      g += dg; oL[i] = lim(fl * g); oR[i] = lim(fr * g);
    }
    this.g = g; this.nL = nL; this.nR = nR;
  }
}

// =====================================================================================================================
// 12. GRONDEMENT : sous-graves 20–70 Hz. Couche A : brun à bande limitée (intégrateur à fuite → passe-bas 4e ordre à 1,7·f
//     → passe-haut 14 Hz) ; couche B : 4 sinus désaccordés (f, 1,012 f, 1,5 f, 2 f) qui battent ; modulation d'amplitude lente
//     (`depth`, vitesse et vacillement de hauteur selon `movement`, R en partie indépendant) ; `harmonics` : mise en forme
//     (tanh + terme pair) qui fait apparaître 2f, 3f… audibles sur petits haut-parleurs ; bloqueur de continu final.
// =====================================================================================================================
const RUMBLE_PARAMS = [
  LEVEL(-14), WIDTH(0.6),
  P('frequency', 'Fréquence', 20, 70, 38, { curve: 'exp', unit: 'Hz' }),
  P('depth', 'Profondeur de modulation', 0, 1, 0.6),
  P('movement', 'Mouvement', 0, 1, 0.4),
  P('harmonics', 'Harmoniques', 0, 1, 0.35),
];
const RUM_R = [1, 1.012, 1.5, 2.0], RUM_A = [1, 0.8, 0.35, 0.2], RUM_W = [1.9, 2.7, 1.1, 2.3];
class Rumble extends Base {
  constructor(sr, seed) {
    super(sr, seed, RUMBLE_PARAMS, 12);
    const r = this.rand, csr = sr / CTL;
    this.pL = new Float64Array(4); this.pR = new Float64Array(4); this.inc = new Float64Array(4);
    for (let k = 0; k < 4; k++) { this.pL[k] = r() * TAU; this.pR[k] = this.pL[k]; }
    this.yl = 0; this.yr = 0; this.rho = Math.exp(-TAU * 6 / sr);
    this.lpL1 = new Biquad(); this.lpL2 = new Biquad(); this.lpR1 = new Biquad(); this.lpR2 = new Biquad(); this.hpL = new Biquad(); this.hpR = new Biquad();
    this.dcL = new DCBlock(sr, 10); this.dcR = new DCBlock(sr, 10);
    this.aL1 = new SlowRand(r, csr, 0.3); this.aL2 = new SlowRand(r, csr, 0.9); this.aR1 = new SlowRand(r, csr, 0.3); this.aR2 = new SlowRand(r, csr, 0.9); this.wob = new SlowRand(r, csr, 0.5);
    this.amL = 1; this.amR = 1; this.damL = 0; this.damR = 0; this.hk = 0; this.fk = -1; this.wph = new Float64Array(4);
    this.normT = 0.148;
  }
  clear() { this.yl = this.yr = 0; this.lpL1.reset(); this.lpL2.reset(); this.lpR1.reset(); this.lpR2.reset(); this.hpL.reset(); this.hpR.reset(); this.dcL.reset(); this.dcR.reset(); }
  init() { this.amL = this.amR = 1; this.damL = this.damR = 0; this.first = true; }
  ctl(v) {
    const sr = this.sr, mv = v.movement, f = v.frequency * (1 + 0.06 * mv * this.wob.next());
    for (let k = 0; k < 4; k++) this.inc[k] = TAU * f * RUM_R[k] / sr;
    if (Math.abs(v.frequency - this.fk) > 1e-3 * this.fk) {
      this.fk = v.frequency; const fc = clamp(v.frequency * 1.7, 20, sr * 0.4);
      this.lpL1.set('lp', fc, 0.62, 0, sr); this.lpL2.set('lp', fc, 0.9, 0, sr); copyCoef(this.lpR1, this.lpL1); copyCoef(this.lpR2, this.lpL2);
      this.hpL.set('hp', 14, 0.707, 0, sr); copyCoef(this.hpR, this.hpL);
    }
    const rate = 0.1 + 1.1 * mv; this.aL1.setHz(rate); this.aL2.setHz(rate * 2.9); this.aR1.setHz(rate * 1.07); this.aR2.setHz(rate * 3.1);
    const dp = v.depth, w = v.width;
    const mL = 0.5 + 0.5 * (0.65 * this.aL1.next() + 0.35 * this.aL2.next()), mR = 0.5 + 0.5 * (0.65 * this.aR1.next() + 0.35 * this.aR2.next());
    const comp = 1 / (1 - 0.4 * dp), tL = (1 - dp * 0.92 * mL) * comp, tR = (1 - dp * 0.92 * ((1 - w) * mL + w * mR)) * comp;
    if (this.first) { this.amL = tL; this.amR = tR; this.damL = this.damR = 0; this.first = false; } else { this.damL = (tL - this.amL) / CTL; this.damR = (tR - this.amR) / CTL; }
    this.hk = v.harmonics; for (let k = 0; k < 4; k++) this.wph[k] = w * RUM_W[k];
  }
  run(oL, oR, a, b) {
    const rand = this.rand, wc = this.wc, ws = this.ws, dg = this.dg, rho = this.rho, pL = this.pL, pR = this.pR, inc = this.inc, hk = this.hk, damL = this.damL, damR = this.damR, wph = this.wph;
    let g = this.g, yl = this.yl, yr = this.yr, amL = this.amL, amR = this.amR;
    for (let i = a; i < b; i++) {
      const x = gauss(rand), y = gauss(rand);
      yl = x + rho * yl; yr = wc * x + ws * y + rho * yr;
      let sl = 0, sr_ = 0;
      for (let k = 0; k < 4; k++) { pL[k] += inc[k]; if (pL[k] > TAU) pL[k] -= TAU; pR[k] += inc[k]; if (pR[k] > TAU) pR[k] -= TAU; sl += Math.sin(pL[k]) * RUM_A[k]; sr_ += Math.sin(pR[k] + wph[k]) * RUM_A[k]; }
      const nl = this.hpL.process(this.lpL2.process(this.lpL1.process(yl))) * 0.55, nr = this.hpR.process(this.lpR2.process(this.lpR1.process(yr))) * 0.55;
      amL += damL; amR += damR;
      let l = (nl + sl * 0.38) * amL, r = (nr + sr_ * 0.38) * amR;
      if (hk > 0) { l = l + hk * (Math.tanh(2.2 * l) * 0.9 + 0.32 * l * l - l); r = r + hk * (Math.tanh(2.2 * r) * 0.9 + 0.32 * r * r - r); }
      l = this.dcL.process(l); r = this.dcR.process(r);
      g += dg; oL[i] = lim(l * g); oR[i] = lim(r * g);
    }
    this.g = g; this.yl = yl; this.yr = yr; this.amL = amL; this.amR = amR;
  }
}

reg('feedback', 'Larsen', 'tonal', FEEDBACK_PARAMS, Feedback);
reg('metal', 'Métal résonant', 'texture', METAL_PARAMS, Metal);
reg('industrial', 'Drone industriel', 'tonal', INDUSTRIAL_PARAMS, Industrial);
reg('rumble', 'Grondement', 'texture', RUMBLE_PARAMS, Rumble);

// =====================================================================================================================
// 13. BRUIT SATURÉ : bruit blanc → passe-bas 1,8 kHz (structure) → rafales (porte aléatoire à fondus de 2 ms, `density` = part du
//     temps où le bruit passe) → gain `drive` (0…36 dB) → mélange écrêtage dur / repli triangulaire (`fold`, entrée ×(1 + 2,5·fold))
//     → passe-bas de timbre (300 Hz … 12 kHz). Niveau normalisé analytiquement (RMS d'un gaussien écrêté, énergie passant le timbre).
// =====================================================================================================================
const DIST_PARAMS = [
  LEVEL(-16), WIDTH(0.6),
  P('drive', 'Saturation', 0, 36, 18, { unit: 'dB' }),
  P('fold', 'Repli (foldback)', 0, 1, 0.35),
  P('tone', 'Timbre', 0, 1, 0.55),
  P('density', 'Densité des rafales', 0.05, 1, 0.8),
];
/** Φ(x) de la loi normale (Abramowitz–Stegun 7.1.26) */
const normCdf = (x) => {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / SQ2), y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x / 2);
  return 0.5 * (1 + (x < 0 ? -y : y));
};
/** RMS d'un gaussien d'écart-type σ écrêté à ±1 */
const clipRms = (sg) => {
  const a = 1 / sg, Pa = normCdf(a), phi = Math.exp(-a * a / 2) / Math.sqrt(TAU);
  return Math.sqrt(Math.max(1e-9, sg * sg * ((2 * Pa - 1) - 2 * a * phi) + 2 * (1 - Pa)));
};
const foldTri = (z) => { const u = (z + 1) * 0.25; return 4 * Math.abs(u - Math.floor(u + 0.5)) - 1; };
class DistNoise extends Base {
  constructor(sr, seed) {
    super(sr, seed, DIST_PARAMS, 13);
    this.preL = new Biquad(); this.preR = new Biquad(); this.toL = new Biquad(); this.toR = new Biquad();
    this.preL.set('lp', 1800, 0.707, 0, sr); copyCoef(this.preR, this.preL);
    this.tmpT = new Biquad(); this.ft = -1;
    this.on = true; this.left = 0; this.gg = 1; this.G = 8; this.fold = 0.35; this.duty = 0.8;
    this.renorm();
  }
  onSet(id) { if (id !== 'level' && id !== 'width') this.renorm(); }
  renorm() {
    const p = this.p, sr = this.sr, pre = this.preL, t = this.tmpT;
    t.set('lp', 300 * 2 ** (5.3 * p.tone), 0.8, 0, sr);
    const vPre = varGain(sr, (c) => bqMag2(pre, c)), vTone = varGain(sr, (c) => bqMag2(pre, c) * bqMag2(t, c));
    const rc = clipRms(Math.sqrt(vPre) * dbToLin(p.drive)), f = p.fold;
    this.normT = 1.36 / (Math.sqrt(((1 - f) * rc * rc + f * 0.34) * vTone / vPre) * Math.sqrt(p.density));
  }
  clear() { this.preL.reset(); this.preR.reset(); this.toL.reset(); this.toR.reset(); this.gg = 1; this.left = 0; this.on = true; }
  ctl(v) {
    const fc = 300 * 2 ** (5.3 * v.tone);
    if (Math.abs(fc - this.ft) > 2e-3 * this.ft) { this.ft = fc; this.toL.set('lp', fc, 0.8, 0, this.sr); copyCoef(this.toR, this.toL); }
    this.G = dbToLin(v.drive); this.fold = v.fold; this.duty = v.density;
  }
  run(oL, oR, a, b) {
    const rand = this.rand, wc = this.wc, ws = this.ws, dg = this.dg, G = this.G, fold = this.fold, F = 1 + 2.5 * fold, duty = this.duty, sr = this.sr;
    let g = this.g, left = this.left, on = this.on, gg = this.gg;
    for (let i = a; i < b; i++) {
      if (duty >= 0.999) { on = true; left = 1e9; }
      else if (--left <= 0) { on = !on; const mean = 0.03 * sr * (on ? 1 : (1 - duty) / duty); left = Math.max(8, -Math.log(1e-9 + rand()) * mean); }
      gg += ((on ? 1 : 0) - gg) * 0.011;
      const x = gauss(rand), y = gauss(rand);
      const ul = this.preL.process(x) * G * gg, ur = this.preR.process(wc * x + ws * y) * G * gg;
      const yl = (1 - fold) * (ul > 1 ? 1 : ul < -1 ? -1 : ul) + fold * foldTri(ul * F), yr = (1 - fold) * (ur > 1 ? 1 : ur < -1 ? -1 : ur) + fold * foldTri(ur * F);
      g += dg; oL[i] = lim(this.toL.process(yl) * g); oR[i] = lim(this.toR.process(yr) * g);
    }
    this.g = g; this.left = left; this.on = on; this.gg = gg;
  }
}

// =====================================================================================================================
// 14. BRUIT GRANULAIRE : flux de Poisson de grains fenêtrés (Hann) de `size` ms (±40 %), hauteur = centre · 2^(±2·spread octaves).
//     Chaque grain mélange (puissance constante) un sinus (oscillateur à rotation) et un bruit passe-bas dont la coupure suit
//     la hauteur du grain ; `tonality` règle le mélange ; position stéréo aléatoire de largeur `width`. 64 grains simultanés max.
//     viz() renvoie les derniers grains lancés (instant, taille, hauteur, position).
// =====================================================================================================================
const GRAIN_PARAMS = [
  LEVEL(-16), WIDTH(0.8),
  P('size', 'Taille des grains', 2, 150, 28, { curve: 'exp', unit: 'ms' }),
  P('density', 'Densité', 4, 400, 70, { curve: 'exp', unit: '/s' }),
  P('pitch', 'Hauteur centrale', 80, 4000, 700, { curve: 'exp', unit: 'Hz', hint: 'note' }),
  P('spread', 'Dispersion de hauteur', 0, 1, 0.5),
  P('tonality', 'Tonalité (bruit ↔ sinus)', 0, 1, 0.35),
];
const GMAX = 64, WT = 1024;
class Granular extends Base {
  constructor(sr, seed) {
    super(sr, seed, GRAIN_PARAMS, 14);
    this.win = new Float64Array(WT + 1); for (let i = 0; i <= WT; i++) this.win[i] = 0.5 - 0.5 * Math.cos(TAU * i / WT);
    const A = () => new Float64Array(GMAX);
    this.pos = A(); this.len = A(); this.wi = A(); this.sn = A(); this.cs = A(); this.rs = A(); this.rc = A(); this.amp = A(); this.pl = A(); this.pr = A();
    this.na = A(); this.ny = A(); this.nk = A(); this.sk = A();
    this.n = 0; this.next = 0; this.recent = new Float32Array(12 * 4); this.rw = 0; this.t = 0;
    this.size = 28; this.dens = 70; this.pitch = 700; this.spread = 0.5; this.tonal = 0.35; this.normT = 1.0;
  }
  clear() { this.n = 0; this.next = 0; }
  init() { this.next = 0; this.t = 0; }
  ctl(v) {
    this.size = v.size; this.dens = v.density; this.pitch = v.pitch; this.spread = v.spread; this.tonal = v.tonality;
    const P0 = 0.219 * v.density * v.size * 0.001;
    this.normT = 1 / Math.sqrt(Math.max(P0, 0.004));
  }
  spawn() {
    if (this.n >= GMAX) return;
    const r = this.rand, sr = this.sr, j = this.n++;
    const len = Math.max(10, this.size * 0.001 * sr * (0.6 + 0.8 * r()));
    const f = clamp(this.pitch * 2 ** ((r() * 2 - 1) * this.spread * 2), 30, sr * 0.4), w = TAU * f / sr, ph = r() * TAU;
    const pan = 0.5 + (r() - 0.5) * this.v.width, t = this.tonal;
    this.pos[j] = 0; this.len[j] = len; this.wi[j] = WT / len; this.sn[j] = Math.sin(ph); this.cs[j] = Math.cos(ph); this.rs[j] = Math.sin(w); this.rc[j] = Math.cos(w);
    this.amp[j] = 0.5 + 0.5 * r(); this.pl[j] = Math.cos(pan * Math.PI / 2) * SQ2; this.pr[j] = Math.sin(pan * Math.PI / 2) * SQ2;
    const a = 1 - Math.exp(-TAU * Math.min(2 * f, sr * 0.45) / sr); this.na[j] = a; this.ny[j] = 0;
    this.nk[j] = Math.sqrt(1 - t) / Math.sqrt(a / (2 - a)); this.sk[j] = Math.sqrt(t) * SQ2;
    const k = this.rw * 4; this.recent[k] = this.t; this.recent[k + 1] = len / sr * 1000; this.recent[k + 2] = f; this.recent[k + 3] = pan; this.rw = (this.rw + 1) % 12;
  }
  run(oL, oR, a, b) {
    const rand = this.rand, dg = this.dg, sr = this.sr, win = this.win;
    let g = this.g, next = this.next;
    for (let i = a; i < b; i++) {
      next -= 1;
      while (next <= 0) { this.spawn(); next += -Math.log(1e-9 + rand()) * sr / this.dens; }
      let l = 0, r = 0;
      for (let j = 0; j < this.n; j++) {
        const p = this.pos[j];
        if (p >= this.len[j]) { const e = --this.n; if (j !== e) { this.pos[j] = this.pos[e]; this.len[j] = this.len[e]; this.wi[j] = this.wi[e]; this.sn[j] = this.sn[e]; this.cs[j] = this.cs[e]; this.rs[j] = this.rs[e]; this.rc[j] = this.rc[e]; this.amp[j] = this.amp[e]; this.pl[j] = this.pl[e]; this.pr[j] = this.pr[e]; this.na[j] = this.na[e]; this.ny[j] = this.ny[e]; this.nk[j] = this.nk[e]; this.sk[j] = this.sk[e]; } j--; continue; }
        const w = win[(p * this.wi[j]) | 0] * this.amp[j];
        const s = this.sn[j], c = this.cs[j]; this.sn[j] = s * this.rc[j] + c * this.rs[j]; this.cs[j] = c * this.rc[j] - s * this.rs[j];
        const ny = this.ny[j] + this.na[j] * (gauss(rand) - this.ny[j]); this.ny[j] = ny;
        const v = w * (this.nk[j] * ny + this.sk[j] * s);
        l += v * this.pl[j]; r += v * this.pr[j]; this.pos[j] = p + 1;
      }
      g += dg; oL[i] = lim(l * g); oR[i] = lim(r * g);
    }
    this.g = g; this.next = next; this.t += (b - a) / sr;
  }
  viz() {
    const out = [];
    for (let i = 0; i < 12; i++) { const k = ((this.rw + i) % 12) * 4; if (this.recent[k + 1] > 0) out.push({ t: this.recent[k], ms: this.recent[k + 1], hz: this.recent[k + 2], pan: this.recent[k + 3] }); }
    return { grains: out, active: this.n };
  }
}

// =====================================================================================================================
// 15. IMPULSIONS : impulsions de Poisson (intervalle = T·(regularity + (1 − regularity)·Exp(1)) : 0 = Poisson pur, 1 = métronome),
//     amplitude aléatoire 0,4–1, polarité tirée avec P(+) = (1 + polarity)/2, envoyées aux deux canaux (probabilité 1 − width) ou à
//     un seul ; chaque canal traverse un passe-bande résonant (Q jusqu'à 80 : sonne comme un ping). Niveau normalisé par l'énergie
//     de la réponse impulsionnelle (avec plancher sur le pic pour les cadences très lentes).
// =====================================================================================================================
const IMPULSE_PARAMS = [
  LEVEL(-16), WIDTH(0.6),
  P('rate', 'Cadence', 0.5, 300, 9, { curve: 'exp', unit: '/s' }),
  P('freq', 'Fréquence de résonance', 80, 9000, 900, { curve: 'exp', unit: 'Hz', hint: 'note' }),
  P('q', 'Résonance (Q)', 0.7, 80, 9, { curve: 'exp' }),
  P('regularity', 'Régularité', 0, 1, 0.3),
  P('polarity', 'Polarité', -1, 1, 0, {}),
];
class Impulses extends Base {
  constructor(sr, seed) {
    super(sr, seed, IMPULSE_PARAMS, 15);
    this.fL = new Biquad(); this.fR = new Biquad(); this.tmp = new Biquad();
    this.until = 0; this.xl = 0; this.xr = 0; this.rate = 9; this.reg = 0.3; this.pol = 0; this.fk = -1;
    this.renorm();
  }
  onSet(id) { if (id === 'rate' || id === 'freq' || id === 'q') this.renorm(); }
  renorm() {
    const p = this.p, t = this.tmp; t.set('bp', p.freq, p.q, 0, this.sr);
    const e = varGain(this.sr, (c) => bqMag2(t, c)), pm = p.rate / this.sr * 0.52 * e, pk = t.b0 * t.b0;
    this.normT = 2.0 / Math.sqrt(pm + 0.02 * pk);
  }
  clear() { this.fL.reset(); this.fR.reset(); this.until = 0; }
  init() { this.until = Math.round(0.02 * this.sr); }
  ctl(v) {
    const k = v.freq * 1e3 + v.q;
    if (Math.abs(k - this.fk) > 1e-4 * this.fk) {
      this.fk = k; this.fL.set('bp', v.freq, v.q, 0, this.sr); this.fR.set('bp', v.freq * (1 + 0.06 * v.width), v.q, 0, this.sr);
    }
    this.rate = v.rate; this.reg = v.regularity; this.pol = v.polarity;
  }
  run(oL, oR, a, b) {
    const rand = this.rand, dg = this.dg, sr = this.sr, width = this.v.width;
    let g = this.g, until = this.until;
    for (let i = a; i < b; i++) {
      let xl = 0, xr = 0;
      if (--until <= 0) {
        const amp = 0.4 + 0.6 * rand(), sgn = rand() < (1 + this.pol) * 0.5 ? 1 : -1, x = amp * sgn;
        const both = rand() >= width, toL = both || rand() < 0.5;
        if (toL) xl = x; if (both || !toL) xr = x;
        until = Math.max(1, (this.reg + (1 - this.reg) * -Math.log(1e-9 + rand())) * sr / this.rate);
      }
      g += dg; oL[i] = lim(this.fL.process(xl) * g); oR[i] = lim(this.fR.process(xr) * g);
    }
    this.g = g; this.until = until;
  }
}

// =====================================================================================================================
// 16. CHAOS : système chaotique → oscillateur FM. `system` : Lorenz (RK4, ρ = 10 + 30·chaos : point fixe sous ≈ 0,5 → tonalité
//     stable ; chaotique au-dessus ; dt = 0,6·rate/sr) ou application logistique (r = 3,2 + 0,79·chaos, `rate` itérations/s,
//     interpolation en cosinus). Les 3 variables normalisées pilotent : hauteur de la porteuse (± 1,2 octave · fmdepth),
//     rapport du modulateur (1…2,5) et indice FM (jusqu'à 4·fmdepth). Une trajectoire par canal, mélangées selon la largeur.
// =====================================================================================================================
const CHAOS_PARAMS = [
  LEVEL(-16), WIDTH(0.6),
  PCHOICE('system', 'Système', ['Lorenz', 'Logistique'], 0),
  P('chaos', 'Quantité de chaos', 0, 1, 0.75),
  P('rate', 'Vitesse', 0.2, 2000, 30, { curve: 'exp', unit: 'Hz' }),
  P('pitch', 'Hauteur de base', 40, 2000, 180, { curve: 'exp', unit: 'Hz', hint: 'note' }),
  P('fmdepth', 'Profondeur FM', 0, 1, 0.5),
];
const LZ_S = 10, LZ_B = 8 / 3;
class Chaos extends Base {
  constructor(sr, seed) {
    super(sr, seed, CHAOS_PARAMS, 16);
    const r = this.rand;
    this.st = new Float64Array(6); this.lg = new Float64Array(6); this.ph = new Float64Array(4); this.k = new Float64Array(8);
    this.reseed();
    this.lph = 0; this.rho = 30; this.dt = 0.001; this.sub = 1; this.lr = 3.9; this.linc = 0.001; this.sys = 0; this.fd = 0.5; this.pitch = 180;
    this.nxL = 0; this.nyL = 0; this.nzL = 0; this.nxR = 0; this.nyR = 0; this.nzR = 0; this.normT = 0.9;
  }
  reseed() {
    const r = this.rand;
    this.st[0] = 1 + r(); this.st[1] = 1 + r(); this.st[2] = 20 + 5 * r(); this.st[3] = -1 - r(); this.st[4] = 1 + r(); this.st[5] = 24 + 5 * r();
    this.lg[0] = 0.3 + 0.4 * r(); this.lg[1] = 0.3 + 0.4 * r(); this.lg[2] = 0.3 + 0.4 * r(); this.lg[3] = 0.2 + 0.5 * r(); this.lg[4] = 0.2 + 0.5 * r(); this.lg[5] = 0.2 + 0.5 * r();
    for (let i = 0; i < 4; i++) this.ph[i] = r() * TAU;
  }
  clear() { this.reseed(); this.lph = 0; }
  /** Un pas RK4 de Lorenz sur st[o..o+2] */
  lorenz(o, dt) {
    const s = this.st, x = s[o], y = s[o + 1], z = s[o + 2], rho = this.rho;
    const dx1 = LZ_S * (y - x), dy1 = x * (rho - z) - y, dz1 = x * y - LZ_B * z;
    const x2 = x + 0.5 * dt * dx1, y2 = y + 0.5 * dt * dy1, z2 = z + 0.5 * dt * dz1;
    const dx2 = LZ_S * (y2 - x2), dy2 = x2 * (rho - z2) - y2, dz2 = x2 * y2 - LZ_B * z2;
    const x3 = x + 0.5 * dt * dx2, y3 = y + 0.5 * dt * dy2, z3 = z + 0.5 * dt * dz2;
    const dx3 = LZ_S * (y3 - x3), dy3 = x3 * (rho - z3) - y3, dz3 = x3 * y3 - LZ_B * z3;
    const x4 = x + dt * dx3, y4 = y + dt * dy3, z4 = z + dt * dz3;
    const dx4 = LZ_S * (y4 - x4), dy4 = x4 * (rho - z4) - y4, dz4 = x4 * y4 - LZ_B * z4;
    s[o] = x + dt / 6 * (dx1 + 2 * dx2 + 2 * dx3 + dx4); s[o + 1] = y + dt / 6 * (dy1 + 2 * dy2 + 2 * dy3 + dy4); s[o + 2] = z + dt / 6 * (dz1 + 2 * dz2 + 2 * dz3 + dz4);
  }
  ctl(v) {
    const sr = this.sr; this.sys = this.p.system; this.fd = v.fmdepth; this.pitch = v.pitch;
    this.rho = 10 + 30 * v.chaos; const dt = v.rate * 0.6 / sr; this.sub = Math.max(1, Math.ceil(dt / 0.04)); this.dt = dt / this.sub;
    this.lr = 3.2 + 0.79 * v.chaos; this.linc = clamp(v.rate / sr, 1e-6, 0.5);
    const s = this.st; // garde-fou : un état qui sortirait de l'attracteur est ré-amorcé
    for (let i = 0; i < 6; i++) if (!(Math.abs(s[i]) < 200)) { this.reseed(); break; }
  }
  run(oL, oR, a, b) {
    const dg = this.dg, wc = this.wc, ws = this.ws, fd = this.fd, pitch = this.pitch, sr = this.sr, ph = this.ph, st = this.st, lg = this.lg, sys = this.sys;
    let g = this.g, lph = this.lph;
    for (let i = a; i < b; i++) {
      let xl, yl, zl, xr, yr, zr;
      if (sys === 0) {
        for (let q = 0; q < this.sub; q++) { this.lorenz(0, this.dt); this.lorenz(3, this.dt); }
        xl = st[0] / 20; yl = st[1] / 26; zl = (st[2] - 25) / 18; xr = st[3] / 20; yr = st[4] / 26; zr = (st[5] - 25) / 18;
      } else {
        lph += this.linc;
        if (lph >= 1) { lph -= 1; const r = this.lr; lg[2] = lg[1]; lg[1] = lg[0]; lg[0] = r * lg[0] * (1 - lg[0]); lg[5] = lg[4]; lg[4] = lg[3]; lg[3] = r * lg[3] * (1 - lg[3]); if (lg[0] < 1e-4 || lg[0] > 0.9999) lg[0] = 0.37; if (lg[3] < 1e-4 || lg[3] > 0.9999) lg[3] = 0.61; }
        const u = 0.5 - 0.5 * Math.cos(Math.PI * lph);
        xl = (lg[1] + (lg[0] - lg[1]) * u) * 2 - 1; yl = (lg[2] + (lg[1] - lg[2]) * u) * 2 - 1; zl = yl;
        xr = (lg[4] + (lg[3] - lg[4]) * u) * 2 - 1; yr = (lg[5] + (lg[4] - lg[5]) * u) * 2 - 1; zr = yr;
      }
      const fcL = pitch * 2 ** (fd * 1.2 * xl), fcR = pitch * 2 ** (fd * 1.2 * xr);
      ph[0] += TAU * fcL / sr; if (ph[0] > TAU) ph[0] -= TAU; ph[1] += TAU * fcL * (1.75 + 0.75 * yl) / sr; if (ph[1] > TAU) ph[1] -= TAU;
      ph[2] += TAU * fcR / sr; if (ph[2] > TAU) ph[2] -= TAU; ph[3] += TAU * fcR * (1.75 + 0.75 * yr) / sr; if (ph[3] > TAU) ph[3] -= TAU;
      const l = Math.sin(ph[0] + 4 * fd * (0.55 + 0.45 * zl) * Math.sin(ph[1])), r0 = Math.sin(ph[2] + 4 * fd * (0.55 + 0.45 * zr) * Math.sin(ph[3]));
      const r = wc * l + ws * r0;
      g += dg; oL[i] = lim(l * SQ2 * 1.1 * g); oR[i] = lim(r * SQ2 * 1.1 * g);
      this.nxL = xl; this.nyL = yl; this.nzL = zl;
    }
    this.g = g; this.lph = lph;
  }
  viz() { return { x: this.nxL, y: this.nyL, z: this.nzL, system: this.sys }; }
}

reg('distnoise', 'Bruit saturé', 'texture', DIST_PARAMS, DistNoise);
reg('granularnoise', 'Bruit granulaire', 'texture', GRAIN_PARAMS, Granular);
reg('impulses', 'Impulsions', 'texture', IMPULSE_PARAMS, Impulses);
reg('chaos', 'Chaos', 'tonal', CHAOS_PARAMS, Chaos);


return { SOURCES };
})();

// ---- registry.js ----
__m['registry.js'] = (() => {
// Registre unique des effets du laboratoire (toutes familles) et des sources ; tables de correspondance pour les macros.
const { DIST_FX, DEGRADE_FX } = __m['fx-dist.js'];
const { FREQ_FX } = __m['fx-freq.js'];
const { TIME_FX } = __m['fx-time.js'];
const { FEEDBACK_FX } = __m['feedback.js'];
const { GRAIN_FX } = __m['granular.js'];
const { DRONE_FX } = __m['drone.js'];
const { SPECTRAL_FX } = __m['spectral.js'];
const { FUZZ_ARCH } = __m['fuzzarch.js'];
const { SOURCES } = __m['sources.js'];
const EFFECTS = { ...DIST_FX, ...DEGRADE_FX, ...FREQ_FX, ...TIME_FX, ...FEEDBACK_FX, ...GRAIN_FX, ...DRONE_FX, ...SPECTRAL_FX, ...FUZZ_ARCH };

const FAMILIES = ['fuzz', 'degrade', 'filter', 'time', 'grain', 'feedback', 'spectral', 'modulation', 'resonance'];
const effectsOfFamily = (fam) => Object.values(EFFECTS).filter((d) => d.family === fam);

/** Macros : poids (en unités normalisées par unité de macro) appliqués à tout paramètre de ce nom présent dans la chaîne. */
const MACROS = [
  { id: 'grain', label: 'GRAIN', w: { density: 0.6, spray: 0.5, scatter: 0.5, destroy: 0.4, chance: 0.4, reverse: 0.3, crackle: 0.4, pop: 0.4, stutter: 0.3 } },
  { id: 'dirt', label: 'DIRT', w: { drive: 0.5, bits: -0.6, grit: 0.5, hiss: 0.4, warmth: 0.3, corrupt: 0.4, severity: 0.4, fold: -0.4, threshold: -0.4, sag: 0.4, input: 0.3 } },
  { id: 'chaos', label: 'CHAOS', w: { chaos: 0.6, wobble: 0.5, drift: 0.5, chance: 0.4, scramble: 0.5, corrupt: 0.3, spray: 0.3 } },
  { id: 'pressure', label: 'PRESSURE', w: { drive: 0.35, sag: 0.5, input: 0.3, res: 0.3, gain: 0.3 } },
  { id: 'decay', label: 'DECAY', w: { feedback: 0.4, decay: 0.5, size: 0.4, damp: -0.3 } },
  { id: 'density', label: 'DENSITY', w: { density: 0.5, taps: 0.5, crackle: 0.4, amount: 0.5, pop: 0.3, voices: 0.5 } },
  { id: 'instability', label: 'INSTABILITY', w: { instab: 0.6, wow: 0.5, flutter: 0.5, wobble: 0.4, drift: 0.3, detune: 0.5, chaos: 0.3 } },
  { id: 'depth', label: 'DEPTH', w: { depth: 0.5, width: 0.3, spread: 0.3, size: 0.2, evolve: 0.3 } },
];
/** Traitement de repli quand aucun paramètre de la chaîne ne répond à la macro : garantit qu'elle s'entend toujours. */
const MACRO_FALLBACK = {
  grain: { fx: 'granulardestroyer', set: { destroy: 0.5, density: 30, mix: 1 }, mixFrom: 'mix' },
  dirt: { fx: 'saturation', set: { drive: 22, level: -8 }, mixFrom: 'mix' },
  chaos: { fx: 'glitch', set: {}, mixFrom: 'mix' },
  pressure: { fx: 'heavy', set: { drive: 20, level: -10 }, mixFrom: 'mix' },
  decay: { fx: 'reverb', set: { size: 0.9, damp: 0.4 }, mixFrom: 'mix', scale: 0.6 },
  density: { fx: 'staticfx', set: {}, mixFrom: 'mix' },
  instability: { fx: 'wowflutter', set: {}, mixFrom: 'mix' },
  depth: { fx: 'stereomod', set: { mode: 2, depth: 0.9 }, mixFrom: 'mix' },
};

return { EFFECTS, FAMILIES, effectsOfFamily, MACROS, MACRO_FALLBACK, SOURCES };
})();

// ---- mod.js ----
__m['mod.js'] = (() => {
// CHAOS MODULATOR — générateurs de modulation (LFO, aléatoire lissé, échantillonneur-bloqueur, enveloppe, séquenceur à pas, chaos)
// et matrice de modulation : une source peut piloter plusieurs paramètres. Les déplacements sont exprimés en unités normalisées
// (0…1 de la plage du paramètre) : un même « amount » a donc un sens musical identique pour tous les paramètres.
// Modes de cadence : libre (Hz), synchronisé au tempo (divisions), chaotique (la vitesse elle-même dérive de façon aléatoire).
const { P, PCHOICE, TAU, clamp, lerp, rng, gauss, toNorm, fromNorm } = __m['core.js'];
const { Params } = __m['core.js'];
const DIVS = ['1/1', '1/2', '1/4', '1/8', '1/16', '1/32', '1/4 pointée', '1/8 triolet'];
const BEATS = [4, 2, 1, 0.5, 0.25, 0.125, 1.5, 1 / 3];
const COMMON = () => [
  PCHOICE('mode', 'Cadence', ['Libre', 'Synchro tempo', 'Chaotique'], 0),
  P('rate', 'Vitesse libre', 0.03, 25, 1.2, { curve: 'exp', unit: 'Hz' }),
  PCHOICE('div', 'Division (synchro)', DIVS, 2),
  P('chaos', 'Dérive de vitesse (chaotique)', 0, 1, 0.6),
  P('depth', 'Profondeur', 0, 1, 1),
];
const smoothstep = (t) => t * t * (3 - 2 * t);

class Modulator {
  constructor(def, sr, seed) {
    this.def = def; this.sr = sr; this.r = rng(seed ^ 0x9e3779b9); this.params = new Params(def.params); this.p = this.params.p;
    this.ph = 0; this.cur = 0; this.prev = 0; this.next = 0; this.out = 0; this.walk = 0; this.walkT = 0; this.k = 0; this.lg = 0.37; this.env = 0; this.sh = 0; this.slewed = 0;
    this.next = this.pick(); this.prev = this.pick();
  }
  set(id, v) { this.params.set(id, v); }
  get kind() { return this.def.id; }
  pick() { return this.r() * 2 - 1; }
  freq(bpm) {
    const p = this.p, mode = p.mode | 0;
    if (mode === 1) return (bpm / 60) / BEATS[p.div | 0];
    if (mode === 2) return p.rate * 2 ** (this.walk * 2.2 * p.chaos);
    return p.rate;
  }
  reset() { this.ph = 0; this.walk = this.walkT = 0; this.env = 0; this.k = 0; this.out = 0; }
  /** Avance de n échantillons ; renvoie la valeur de modulation (−1…1, ou 0…1 pour l'enveloppe) multipliée par la profondeur. */
  tick(n, ctx = {}) {
    const p = this.p, sr = this.sr, id = this.def.id;
    if ((p.mode | 0) === 2) { const u = n / 32; this.walkT = clamp(this.walkT * 0.996 ** u + gauss(this.r) * 0.1 * Math.sqrt(u), -1.5, 1.5); this.walk += (this.walkT - this.walk) * Math.min(1, n / sr * 6); }
    if (id === 'envmod') {
      const x = ctx.level || 0, ka = 1 - Math.exp(-n / (Math.max(0.0005, p.attack) * sr)), kr = 1 - Math.exp(-n / (Math.max(0.005, p.release) * sr));
      this.env += (x * p.gain - this.env) * (x > this.env ? ka : kr); this.out = clamp(this.env, 0, 1) * p.depth; return this.out;
    }
    const f = this.freq(ctx.bpm || 120); this.ph += f * n / sr; let wrapped = false; while (this.ph >= 1) { this.ph -= 1; wrapped = true; this.k = (this.k + 1) | 0; }
    let v = 0; const ph = this.ph;
    if (id === 'lfo') {
      const sh = p.shape | 0, x = (ph + p.phase) % 1;
      v = sh === 0 ? Math.sin(TAU * x) : sh === 1 ? 1 - 4 * Math.abs(x - 0.5) : sh === 2 ? 2 * x - 1 : sh === 3 ? (x < 0.5 ? 1 : -1) : 1 - 2 * x;
      if (sh === 3 && p.smooth > 0) { const w = p.smooth * 0.25; const e = x < 0.5 ? Math.min(1, x / Math.max(w, 1e-4)) : Math.min(1, (x - 0.5) / Math.max(w, 1e-4)); v = x < 0.5 ? lerp(-1, 1, smoothstep(e)) : lerp(1, -1, smoothstep(e)); }
    } else if (id === 'randmod') {
      if (wrapped) { this.prev = this.next; this.next = this.pick(); }
      const t = ph; v = lerp(this.prev, this.next, lerp(t, smoothstep(t), p.smooth));
    } else if (id === 'samplehold') {
      if (wrapped) this.sh = this.pick();
      const kk = 1 - Math.exp(-n / (Math.max(0.0005, p.slew * 0.4) * sr)); this.slewed += (this.sh - this.slewed) * (p.slew <= 0.001 ? 1 : kk); v = this.slewed;
    } else if (id === 'steps') {
      const cnt = p.length | 0; if (wrapped) { this.prev = this.cur; }
      const idx = this.k % cnt; this.cur = p['s' + (idx + 1)];
      const prevIdx = (idx + cnt - 1) % cnt; v = lerp(p['s' + (prevIdx + 1)], this.cur, p.glide <= 0.001 ? 1 : smoothstep(clamp(ph / Math.max(0.02, p.glide), 0, 1)));
    } else if (id === 'chaosmod') {
      if (wrapped) { this.prev = this.next; this.lg = p.r * this.lg * (1 - this.lg); if (this.lg < 1e-3 || this.lg > 0.999 || this.lg !== this.lg) this.lg = 0.2 + this.r() * 0.6; this.next = this.lg * 2 - 1; }
      v = lerp(this.prev, this.next, lerp(ph, smoothstep(ph), p.smooth));
    }
    this.out = v * p.depth; return this.out;
  }
  state() { return { out: this.out, ph: this.ph, k: this.k }; }
}
const mk = (id, label, extra) => { const def = { id, label, params: extra }; def.create = (sr = 48000, seed = 1) => new Modulator(def, sr, seed); return def; };
const STEP_P = Array.from({ length: 8 }, (_, i) => P('s' + (i + 1), 'Pas ' + (i + 1), -1, 1, [0.8, -0.2, 0.4, -0.9, 0.1, 0.6, -0.5, 0.3][i]));
const MODULATORS = {
  lfo: mk('lfo', 'LFO', [...COMMON(), PCHOICE('shape', 'Forme', ['Sinus', 'Triangle', 'Dent de scie', 'Carré', 'Dent inversée'], 0), P('phase', 'Phase', 0, 0.5, 0), P('smooth', 'Arrondi du carré', 0, 1, 0.2)]),
  randmod: mk('randmod', 'Aléatoire lissé', [...COMMON(), P('smooth', 'Lissage', 0, 1, 0.6)]),
  samplehold: mk('samplehold', 'Échantillonneur-bloqueur', [...COMMON(), P('slew', 'Glissement', 0, 1, 0)]),
  steps: mk('steps', 'Séquenceur à pas', [...COMMON(), P('length', 'Nombre de pas', 2, 8, 8, { curve: 'int' }), P('glide', 'Glissando', 0, 1, 0.1), ...STEP_P]),
  chaosmod: mk('chaosmod', 'Chaos (logistique)', [...COMMON(), P('r', 'Paramètre r', 3.5, 3.99, 3.9), P('smooth', 'Lissage', 0, 1, 0.5)]),
  envmod: mk('envmod', 'Suiveur d’enveloppe', [P('attack', 'Attaque', 0.0005, 0.5, 0.01, { curve: 'exp', unit: 's' }), P('release', 'Relâchement', 0.01, 2, 0.25, { curve: 'exp', unit: 's' }), P('gain', 'Sensibilité', 0.5, 12, 4, { curve: 'exp' }), P('depth', 'Profondeur', 0, 1, 1)]),
};

/**
 * Matrice : sources (id → Modulator) et routes { src, slot, param, amount ∈ [−1, 1] }.
 * offsets() calcule, pour chaque cible (« slot:param »), la somme des (valeur × amount) en unités normalisées.
 */
class ModMatrix {
  constructor(sr = 48000) { this.sr = sr; this.sources = new Map(); this.routes = []; this.seedBase = 1; }
  addSource(id, type, params = {}, seed) { const def = MODULATORS[type]; if (!def) throw new Error('source de modulation inconnue : ' + type); const m = def.create(this.sr, seed ?? (this.seedBase + this.sources.size * 17)); for (const [k, v] of Object.entries(params)) m.set(k, v); m.id = id; this.sources.set(id, m); return m; }
  removeSource(id) { this.sources.delete(id); this.routes = this.routes.filter((r) => r.src !== id); }
  route(src, slot, param, amount) { const r = this.routes.find((x) => x.src === src && x.slot === slot && x.param === param); if (r) r.amount = amount; else this.routes.push({ src, slot, param, amount }); }
  unroute(src, slot, param) { this.routes = this.routes.filter((r) => !(r.src === src && r.slot === slot && r.param === param)); }
  reset() { for (const m of this.sources.values()) m.reset(); }
  offsets(n, ctx, out = new Map()) {
    out.clear(); const vals = new Map();
    for (const [id, m] of this.sources) vals.set(id, m.tick(n, ctx));
    for (const r of this.routes) { const v = vals.get(r.src); if (v === undefined) continue; const key = r.slot + ':' + r.param; out.set(key, (out.get(key) || 0) + v * r.amount); }
    return out;
  }
  values() { const o = {}; for (const [id, m] of this.sources) o[id] = m.out; return o; }
}
/** Valeur de paramètre = base décalée de offset (unités normalisées), bornée à la plage. */
function modulated(def, base, offset) { return fromNorm(def, clamp(toNorm(def, base) + offset, 0, 1)); }

return { MODULATORS, ModMatrix, modulated };
})();

// ---- limiter.js ----
__m['limiter.js'] = (() => {
// Limiteur de sortie réel (anticipation 2 ms) + mesures crête / RMS / réduction de gain.
// Garantie : |sortie| ≤ plafond — par le gain anticipé d'abord, puis par un écrêtage de sécurité (jamais atteint en pratique).
// Principe : gain cible = min(1, plafond/|x|) ; minimum glissant sur la fenêtre d'anticipation, moyenne glissante sur la même fenêtre
// (la sortie retardée d'une fenêtre est donc toujours sous le plafond), puis relâchement exponentiel.
const { dbToLin, clamp } = __m['core.js'];
class Limiter {
  constructor(sr = 48000, ceilingDb = -1, releaseMs = 120, lookMs = 2) {
    this.sr = sr; this.D = Math.max(8, Math.round(lookMs * 0.001 * sr)); this.N = this.D + 1;
    this.bufL = new Float32Array(this.D); this.bufR = new Float32Array(this.D);
    this.w = 0;
    this.dqIdx = new Int32Array(this.N + 2); this.dqVal = new Float64Array(this.N + 2); this.dh = 0; this.dt = 0; this.t = 0; // deque min glissant
    this.mring = new Float64Array(this.N).fill(1); this.msum = this.N; this.mw = 0;
    this.s = 1; this.setCeiling(ceilingDb); this.setRelease(releaseMs);
    this.peakL = 0; this.peakR = 0; this.rmsL = 0; this.rmsR = 0; this.gr = 1; this.kRms = 1 - Math.exp(-1 / (0.3 * sr)); this.kPk = Math.exp(-1 / (0.6 * sr));
    this.clipped = 0; // nombre d'échantillons touchés par l'écrêtage de sécurité (doit rester 0)
    this.enabled = true;
  }
  setCeiling(db) { this.ceil = dbToLin(clamp(db, -24, 0)); }
  setRelease(ms) { this.kr = 1 - Math.exp(-1 / (Math.max(5, ms) * 0.001 * this.sr)); }
  get latency() { return this.D; }
  reset() { this.bufL.fill(0); this.bufR.fill(0); this.mring.fill(1); this.msum = this.N; this.dh = this.dt = 0; this.s = 1; this.peakL = this.peakR = this.rmsL = this.rmsR = 0; this.gr = 1; }
  /** En place : L et R sont retardés de latency échantillons. */
  process(L, R, n) {
    const N = this.N, c = this.ceil, ix = this.dqIdx, vx = this.dqVal, M = this.N + 2;
    for (let i = 0; i < n; i++) {
      let xl = L[i], xr = R[i];
      if (xl !== xl) xl = 0; if (xr !== xr) xr = 0;
      const a = Math.max(Math.abs(xl), Math.abs(xr));
      const need = a > c ? c / a : 1;
      // minimum glissant sur N échantillons
      const t = this.t++;
      while (this.dt !== this.dh && vx[(this.dt - 1 + M) % M] >= need) this.dt = (this.dt - 1 + M) % M;
      ix[this.dt] = t; vx[this.dt] = need; this.dt = (this.dt + 1) % M;
      while (ix[this.dh] <= t - N) this.dh = (this.dh + 1) % M;
      const mn = vx[this.dh];
      // moyenne glissante du minimum
      this.msum += mn - this.mring[this.mw]; this.mring[this.mw] = mn; this.mw = (this.mw + 1) % N;
      let g = this.msum / N; if (g > 1) g = 1;
      // relâchement
      this.s = g < this.s ? g : this.s + (g - this.s) * this.kr; const gf = this.s < g ? this.s : g;
      // sortie retardée
      const dl = this.bufL[this.w], dr = this.bufR[this.w]; this.bufL[this.w] = xl; this.bufR[this.w] = xr; this.w = (this.w + 1) % this.D;
      let yl = this.enabled ? dl * gf : dl, yr = this.enabled ? dr * gf : dr;
      if (this.enabled) { const tol = c * 1.0001; if (yl > c) { if (yl > tol) this.clipped++; yl = c; } else if (yl < -c) { if (yl < -tol) this.clipped++; yl = -c; } if (yr > c) { if (yr > tol) this.clipped++; yr = c; } else if (yr < -c) { if (yr < -tol) this.clipped++; yr = -c; } }
      L[i] = yl; R[i] = yr;
      const al = yl < 0 ? -yl : yl, ar = yr < 0 ? -yr : yr;
      this.peakL = al > this.peakL ? al : this.peakL * this.kPk; this.peakR = ar > this.peakR ? ar : this.peakR * this.kPk;
      this.rmsL += (yl * yl - this.rmsL) * this.kRms; this.rmsR += (yr * yr - this.rmsR) * this.kRms; this.gr = gf;
    }
  }
  meters() { return { peakL: this.peakL, peakR: this.peakR, rmsL: Math.sqrt(this.rmsL), rmsR: Math.sqrt(this.rmsR), gr: this.gr }; }
}

return { Limiter };
})();

// ---- engine.js ----
__m['engine.js'] = (() => {
// MOTEUR DU NOISE GENERATOR — graphe : sources (mixées) → chaîne modulaire (série / parallèle) → macros de repli → master → limiteur réel → sortie.
// JavaScript pur : identique dans Node (rendu hors ligne, tests, mutations) et dans l'AudioWorklet (temps réel).
//
// Sécurité (testée) :
//  - limiteur de sortie à anticipation (plafond réglable) : |sortie| ≤ plafond, toujours ;
//  - panic() : descente du gain en quelques ms puis remise à zéro complète (sources, chaîne, modulation, limiteur) ; resume() relance ;
//  - détection d'emballement : valeur non finie ou crête pré-limiteur > 64 ⇒ coupure automatique + événement ;
//  - tous les gains (source on/off, effet on/off, master) sont rampés : pas de clic ;
//  - chaque Feedback Lab possède son propre garde de boucle (voir feedback.js).
const { clamp, dbToLin, rng, toNorm, fromNorm, DCBlock, coerce } = __m['core.js'];
const { EFFECTS, SOURCES, MACROS, MACRO_FALLBACK, FAMILIES, effectsOfFamily } = __m['registry.js'];
const { ModMatrix, modulated, MODULATORS } = __m['mod.js'];
const { Limiter } = __m['limiter.js'];
const BLK = 128;
const mkBuf = () => new Float32Array(BLK);

/** Source externe : échantillon importé (lecture en boucle) ou entrée live (micro). */
class External {
  constructor(kind, sr) { this.kind = kind; this.sr = sr; this.buf = null; this.pos = 0; this.loop = true; this.done = false; this.level = -12; this.p = { level: -12 }; }
  set(id, v) { if (id === 'level') this.level = this.p.level = clamp(+v || 0, -48, 12); }
  setSample(L, R, loop = true) { this.buf = { L, R: R || L }; this.pos = 0; this.loop = loop; this.done = false; }
  process(inL, inR, oL, oR, n) {
    const g = dbToLin(this.level);
    if (this.kind === 'mic') { for (let i = 0; i < n; i++) { oL[i] = (inL ? inL[i] : 0) * g; oR[i] = (inR ? inR[i] : inL ? inL[i] : 0) * g; } return; }
    const b = this.buf; if (!b || !b.L.length) { oL.fill(0, 0, n); oR.fill(0, 0, n); return; }
    const N = b.L.length; for (let i = 0; i < n; i++) { if (this.done) { oL[i] = oR[i] = 0; continue; } oL[i] = b.L[this.pos] * g; oR[i] = b.R[this.pos] * g; if (++this.pos >= N) { if (this.loop) this.pos = 0; else this.done = true; } }
  }
  reset() { this.pos = 0; this.done = false; }
}
const EXTERNAL_DEFS = {
  sample: { id: 'sample', label: 'Fichier importé', group: 'externe', params: [{ id: 'level', label: 'Niveau', min: -48, max: 12, def: -12, curve: 'lin', unit: 'dB' }] },
  mic: { id: 'mic', label: 'Micro / entrée', group: 'externe', params: [{ id: 'level', label: 'Niveau', min: -48, max: 12, def: -12, curve: 'lin', unit: 'dB' }] },
};

class Engine {
  constructor(sr = 48000, seed = 1) {
    this.sr = sr; this.seed = seed; this.bpm = 120;
    this.sources = []; this.chain = []; this.mod = new ModMatrix(sr); this.nextId = 1;
    this.macros = MACROS.map((m) => ({ id: m.id, value: 0, targets: [] }));
    this.fallback = {}; this.master = { level: 0, ceiling: -1 };
    this.limiter = new Limiter(sr, -1, 120, 2); this.dc = [new DCBlock(sr, 8), new DCBlock(sr, 8)];
    this.mg = 1; this.pg = 1; this.pt = 1; this.panicked = false; this.kPanic = 1 - Math.exp(-1 / (0.0015 * sr)); this.kResume = 1 - Math.exp(-1 / (0.012 * sr));
    this.events = []; this.modded = new Map(); this.offs = new Map(); this.level = 0; this.pre = { peak: 0, rms: 0 };
    this.sL = mkBuf(); this.sR = mkBuf(); this.mL = mkBuf(); this.mR = mkBuf(); this.iL = mkBuf(); this.iR = mkBuf(); this.tL = mkBuf(); this.tR = mkBuf(); this.fL = mkBuf(); this.fR = mkBuf(); this.zero = mkBuf();
    this.samples = new Map(); this.byp = 0; this.bypT = 0; this.dL = mkBuf(); this.dR = mkBuf();
  }
  // ---------- construction ----------
  id(prefix) { return prefix + (this.nextId++); }
  addSource(type, opts = {}) {
    const ext = EXTERNAL_DEFS[type]; const def = SOURCES[type] || ext; if (!def) throw new Error('source inconnue : ' + type);
    const node = ext ? new External(type, this.sr) : def.create(this.sr, (opts.seed ?? this.seed) + this.sources.length * 31);
    const s = { id: opts.id || this.id('src'), type, def, node, on: opts.on !== false, g: 0, base: {} };
    this.sources.push(s); for (const p of def.params) s.base[p.id] = p.def;
    for (const [k, v] of Object.entries(opts.params || {})) this.setParam(s.id, k, v);
    s.g = s.on ? 1 : 0; if (node.snap) node.snap(); return s.id;
  }
  removeSource(id) { this.sources = this.sources.filter((s) => s.id !== id); this.mod.routes = this.mod.routes.filter((r) => r.slot !== id); }
  addFx(type, opts = {}) {
    const def = EFFECTS[type]; if (!def) throw new Error('effet inconnu : ' + type);
    const node = def.create(this.sr, (opts.seed ?? this.seed) + this.chain.length * 53 + 7);
    const f = { id: opts.id || this.id('fx'), type, def, node, on: opts.on !== false, act: opts.on === false ? 0 : 1, mix: opts.mix ?? 1, inDb: opts.inDb ?? 0, outDb: opts.outDb ?? 0, par: !!opts.par, base: {} };
    for (const p of def.params) f.base[p.id] = p.def;
    if (opts.at === undefined || opts.at >= this.chain.length) this.chain.push(f); else this.chain.splice(Math.max(0, opts.at), 0, f);
    for (const [k, v] of Object.entries(opts.params || {})) this.setParam(f.id, k, v);
    node.snap?.(); return f.id;
  }
  removeFx(id) { this.chain = this.chain.filter((f) => f.id !== id); this.mod.routes = this.mod.routes.filter((r) => r.slot !== id); }
  moveFx(id, to) { const i = this.chain.findIndex((f) => f.id === id); if (i < 0) return; const [f] = this.chain.splice(i, 1); this.chain.splice(clamp(to, 0, this.chain.length), 0, f); }
  slot(id) { return this.chain.find((f) => f.id === id) || this.sources.find((s) => s.id === id); }
  setParam(id, param, v) { const s = this.slot(id); if (!s) return false; const d = s.def.params.find((p) => p.id === param); if (!d) return false; v = coerce(d, v); s.base[param] = v; if (!this.modded.has(id + ':' + param)) s.node.set(param, v); return true; }
  setFx(id, patch) { const f = this.chain.find((x) => x.id === id); if (!f) return; for (const k of ['on', 'mix', 'inDb', 'outDb', 'par']) if (k in patch) f[k] = k === 'mix' ? clamp(patch[k], 0, 1) : k === 'inDb' || k === 'outDb' ? clamp(patch[k], -48, 24) : patch[k]; }
  setSource(id, patch) { const s = this.sources.find((x) => x.id === id); if (!s) return; if ('on' in patch) s.on = !!patch.on; }
  setSample(id, L, R, loop = true) { const s = this.sources.find((x) => x.id === id); if (s?.node.setSample) s.node.setSample(L, R, loop); }
  setMacro(id, v) { const m = this.macros.find((x) => x.id === id); if (m) m.value = clamp(v, 0, 1); }
  addMacroTarget(id, slot, param, amount) { const m = this.macros.find((x) => x.id === id); if (m) { const t = m.targets.find((x) => x.slot === slot && x.param === param); if (t) t.amount = amount; else m.targets.push({ slot, param, amount }); } }
  setMaster(patch) { if ('level' in patch) this.master.level = clamp(patch.level, -48, 12); if ('ceiling' in patch) { this.master.ceiling = clamp(patch.ceiling, -24, 0); this.limiter.setCeiling(this.master.ceiling); } }
  /** Compare : contourne toute la chaîne (et les macros de repli) avec un fondu — écoute du signal d'origine (sources seules). */
  setBypass(on) { this.bypT = on ? 1 : 0; }
  setBpm(b) { this.bpm = clamp(b, 20, 300); }

  // ---------- arrêt d'urgence ----------
  panic(reason = 'manuel') { if (this.panicked) return; this.panicked = true; this.pt = 0; this.events.push({ type: 'panic', reason }); }
  resume() { if (!this.panicked) return; this.panicked = false; this.pt = 1; }
  /** Remise à zéro complète sans toucher aux réglages. */
  resetAll() { for (const s of this.sources) s.node.reset?.(); for (const f of this.chain) f.node.reset?.(); for (const k of Object.values(this.fallback)) k.reset?.(); this.mod.reset(); this.limiter.reset(); for (const d of this.dc) d.reset(); this.level = 0; }

  // ---------- modulation ----------
  applyMods(n) {
    const offs = this.offs; this.mod.offsets(n, { bpm: this.bpm, level: this.level }, offs);
    for (const m of this.macros) { if (m.value <= 0) continue; for (const t of m.targets) { const k = t.slot + ':' + t.param; offs.set(k, (offs.get(k) || 0) + m.value * t.amount); } }
    // macros automatiques : par nom de paramètre
    const hit = new Array(this.macros.length).fill(0);
    for (const f of this.chain) {
      if (!f.on && f.act < 0.01) continue;
      for (let mi = 0; mi < MACROS.length; mi++) { const val = this.macros[mi].value; const w = MACROS[mi].w; for (const p of f.def.params) { const wt = w[p.id]; if (wt === undefined || p.curve === 'choice' || p.curve === 'bool') continue; hit[mi]++; if (val > 0) { const k = f.id + ':' + p.id; offs.set(k, (offs.get(k) || 0) + val * wt); } } }
    }
    this.macroHit = hit;
    const seen = new Set();
    for (const [k, off] of offs) {
      const [id, param] = k.split(':'); const s = this.slot(id); if (!s) continue; const d = s.def.params.find((p) => p.id === param); if (!d || d.curve === 'choice' || d.curve === 'bool') continue;
      seen.add(k); s.node.set(param, modulated(d, s.base[param], clamp(off, -1, 1))); this.modded.set(k, true);
    }
    for (const k of [...this.modded.keys()]) if (!seen.has(k)) { const [id, param] = k.split(':'); const s = this.slot(id); if (s) s.node.set(param, s.base[param]); this.modded.delete(k); }
  }
  fallbackNode(mid) {
    if (this.fallback[mid]) return this.fallback[mid];
    const spec = MACRO_FALLBACK[mid]; const node = EFFECTS[spec.fx].create(this.sr, this.seed + 900 + mid.length); for (const [k, v] of Object.entries(spec.set)) node.set(k, v); node.snap?.(); return (this.fallback[mid] = node);
  }

  // ---------- traitement ----------
  /** Écrit n échantillons stéréo dans outL/outR. inL/inR : entrée live (micro) facultative. */
  process(outL, outR, n, inL = null, inR = null) {
    for (let o = 0; o < n; o += BLK) this.block(outL, outR, o, Math.min(BLK, n - o), inL, inR);
  }
  block(outL, outR, o, m, inL, inR) {
    const { sL, sR, mL, mR, tL, tR, iL, iR, fL, fR } = this;
    if (this.panicked && this.pg < 0.001) { // arrêt achevé : tout remettre à zéro, rester muet
      if (!this.wasReset) { this.resetAll(); this.wasReset = true; }
      this.pg = 0; for (let i = 0; i < m; i++) outL[o + i] = outR[o + i] = 0; return;
    }
    this.wasReset = false;
    this.applyMods(m);
    // sources
    mL.fill(0, 0, m); mR.fill(0, 0, m);
    for (const s of this.sources) {
      const tgt = s.on ? 1 : 0; if (s.g === 0 && tgt === 0) continue;
      const inBlockL = inL ? inL.subarray(o, o + m) : null, inBlockR = inR ? inR.subarray(o, o + m) : null;
      s.node.process(inBlockL || this.zero, inBlockR || this.zero, sL, sR, m);
      const g0 = s.g, g1 = g0 + (tgt - g0) * 0.5; s.g = Math.abs(tgt - g1) < 1e-3 ? tgt : g1;
      for (let i = 0; i < m; i++) { const g = g0 + (s.g - g0) * (i / m); mL[i] += sL[i] * g; mR[i] += sR[i] * g; }
    }
    // chaîne
    this.dL.set(mL.subarray(0, m)); this.dR.set(mR.subarray(0, m)); // signal d'origine (pour la comparaison)
    iL.set(mL.subarray(0, m)); iR.set(mR.subarray(0, m)); // entrée du dernier étage série
    for (const f of this.chain) {
      const tgt = f.on ? 1 : 0; if (f.act === 0 && tgt === 0) continue;
      const a0 = f.act; f.act = Math.abs(tgt - a0) < 1e-3 ? tgt : a0 + (tgt - a0) * 0.3; const a1 = f.act;
      const gi = dbToLin(f.inDb), go = dbToLin(f.outDb);
      const srcL = f.par ? iL : mL, srcR = f.par ? iR : mR;
      for (let i = 0; i < m; i++) { tL[i] = srcL[i] * gi; tR[i] = srcR[i] * gi; }
      f.node.process(tL, tR, tL, tR, m);
      if (f.par) { for (let i = 0; i < m; i++) { const w = f.mix * (a0 + (a1 - a0) * (i / m)) * go; mL[i] += tL[i] * w; mR[i] += tR[i] * w; } }
      else {
        iL.set(mL.subarray(0, m)); iR.set(mR.subarray(0, m));
        for (let i = 0; i < m; i++) { const w = f.mix * (a0 + (a1 - a0) * (i / m)); mL[i] = mL[i] * (1 - w) + tL[i] * go * w; mR[i] = mR[i] * (1 - w) + tR[i] * go * w; }
      }
    }
    // macros de repli (aucun paramètre de la chaîne ne répond)
    for (let mi = 0; mi < MACROS.length; mi++) {
      const val = this.macros[mi].value; if (val <= 0.001 || (this.macroHit && this.macroHit[mi] > 0)) continue;
      const spec = MACRO_FALLBACK[MACROS[mi].id], node = this.fallbackNode(MACROS[mi].id), w = clamp(val * (spec.scale || 1), 0, 1);
      node.set('mix', 1); for (let i = 0; i < m; i++) { fL[i] = mL[i]; fR[i] = mR[i]; } node.process(fL, fR, fL, fR, m);
      for (let i = 0; i < m; i++) { mL[i] = mL[i] * (1 - w) + fL[i] * w; mR[i] = mR[i] * (1 - w) + fR[i] * w; }
    }
    if (this.byp !== 0 || this.bypT !== 0) { const b0 = this.byp; this.byp = Math.abs(this.bypT - b0) < 1e-3 ? this.bypT : b0 + (this.bypT - b0) * 0.4; const b1 = this.byp; for (let i = 0; i < m; i++) { const b = b0 + (b1 - b0) * (i / m); mL[i] = mL[i] * (1 - b) + this.dL[i] * b; mR[i] = mR[i] * (1 - b) + this.dR[i] * b; } }
    // master + protection
    const mg1 = dbToLin(this.master.level), mg0 = this.mg; this.mg = mg1; let pk = 0, ss = 0, bad = false;
    const kp = this.pt > this.pg ? this.kResume : this.kPanic;
    for (let i = 0; i < m; i++) {
      const g = mg0 + (mg1 - mg0) * (i / m); this.pg += (this.pt - this.pg) * kp;
      let l = this.dc[0].process(mL[i]) * g * this.pg, r = this.dc[1].process(mR[i]) * g * this.pg;
      if (l !== l || r !== r || l === Infinity || l === -Infinity || r === Infinity || r === -Infinity) { bad = true; l = r = 0; }
      const a = Math.max(Math.abs(l), Math.abs(r)); if (a > pk) pk = a; ss += l * l + r * r; mL[i] = l; mR[i] = r;
    }
    this.level += (Math.sqrt(ss / (2 * m)) - this.level) * 0.3; this.pre.peak = pk; this.pre.rms = Math.sqrt(ss / (2 * m));
    if (bad || pk > 64) { this.panic(bad ? 'valeur non finie' : 'emballement'); this.events.push({ type: 'runaway' }); }
    this.limiter.process(mL, mR, m);
    for (let i = 0; i < m; i++) { outL[o + i] = mL[i]; outR[o + i] = mR[i]; }
  }
  meters() { const l = this.limiter.meters(); return { ...l, prePeak: this.pre.peak, preRms: this.pre.rms, panicked: this.panicked, limiting: l.gr < 0.97 }; }
  viz() { return { meters: this.meters(), mods: this.mod.values(), macros: this.macros.map((m) => m.value), chain: this.chain.map((f) => ({ id: f.id, viz: f.node.viz?.() || null })), sources: this.sources.map((s) => ({ id: s.id, viz: s.node.viz?.() || null })) }; }
  takeEvents() { const e = this.events; this.events = []; return e; }

  // ---------- état / presets ----------
  toJSON() {
    return {
      v: 1, seed: this.seed, bpm: this.bpm, master: { ...this.master },
      sources: this.sources.map((s) => ({ id: s.id, type: s.type, on: s.on, params: { ...s.base } })),
      chain: this.chain.map((f) => ({ id: f.id, type: f.type, on: f.on, mix: f.mix, inDb: f.inDb, outDb: f.outDb, par: f.par, params: { ...f.base } })),
      mods: [...this.mod.sources.values()].map((m) => ({ id: m.id, type: m.def.id, params: { ...m.p } })), routes: this.mod.routes.map((r) => ({ ...r })),
      macros: this.macros.map((m) => ({ id: m.id, value: m.value, targets: m.targets.map((t) => ({ ...t })) })),
    };
  }
  static fromJSON(j, sr = 48000) {
    const e = new Engine(sr, j.seed ?? 1); e.bpm = j.bpm ?? 120; let maxId = 0; const bump = (id) => { const k = parseInt(String(id).replace(/\D/g, ''), 10); if (k > maxId) maxId = k; };
    for (const s of j.sources || []) { e.addSource(s.type, { id: s.id, on: s.on, params: s.params }); bump(s.id); }
    for (const f of j.chain || []) { e.addFx(f.type, { id: f.id, on: f.on, mix: f.mix, inDb: f.inDb, outDb: f.outDb, par: f.par, params: f.params }); bump(f.id); }
    for (const m of j.mods || []) e.mod.addSource(m.id, m.type, m.params);
    for (const r of j.routes || []) e.mod.route(r.src, r.slot, r.param, r.amount);
    for (const m of j.macros || []) { const t = e.macros.find((x) => x.id === m.id); if (t) { t.value = m.value; t.targets = (m.targets || []).map((x) => ({ ...x })); } }
    if (j.master) e.setMaster(j.master); e.nextId = maxId + 1; return e;
  }
  /** Rend `seconds` secondes (+ queue) hors ligne ; renvoie { L, R, sr }. */
  render(seconds, { input = null, tail = 0 } = {}) {
    const n = Math.round((seconds + tail) * this.sr), L = new Float32Array(n), R = new Float32Array(n);
    for (const f of this.chain) f.node.snap?.();
    for (let o = 0; o < n; o += 512) { const m = Math.min(512, n - o); const il = input ? input.L.subarray(o, o + m) : null, ir = input ? input.R.subarray(o, o + m) : null; this.process(L.subarray(o, o + m), R.subarray(o, o + m), m, il, ir); }
    return { L, R, sr: this.sr };
  }
}

return { EXTERNAL_DEFS, Engine, SOURCES, EFFECTS, MACROS, FAMILIES, effectsOfFamily, MODULATORS };
})();

// ---- processeur ----
const { Engine } = __m['engine.js'];
const ALLOWED = new Set(['addSource', 'removeSource', 'addFx', 'removeFx', 'moveFx', 'setParam', 'setFx', 'setSource', 'setSample', 'setMacro', 'addMacroTarget', 'setMaster', 'setBpm', 'setBypass', 'panic', 'resume', 'resetAll']);
class BubuNoise extends AudioWorkletProcessor {
  constructor() {
    super(); this.engine = new Engine(sampleRate, 1); this.t = 0; this.every = Math.max(1, Math.round(sampleRate / 128 / 25));
    this.port.onmessage = (e) => this.onMsg(e.data);
  }
  onMsg(m) {
    try {
      if (m.t === 'load') { const wasPanicked = this.engine.panicked; this.engine = Engine.fromJSON(m.state, sampleRate); if (wasPanicked) this.engine.panic('conservé'); }
      else if (m.t === 'call' && ALLOWED.has(m.method)) this.engine[m.method](...m.args);
      else if (m.t === 'mod') { const e = this.engine; if (m.op === 'add') e.mod.addSource(m.id, m.type, m.params); else if (m.op === 'remove') e.mod.removeSource(m.id); else if (m.op === 'route') e.mod.route(m.src, m.slot, m.param, m.amount); else if (m.op === 'unroute') e.mod.unroute(m.src, m.slot, m.param); else if (m.op === 'set') e.mod.sources.get(m.id)?.set(m.param, m.value); }
      else if (m.t === 'node') { const e = this.engine; const s = e.slot(m.id); const n = s && s.node; if (n && typeof n[m.method] === 'function' && ['trigger', 'stop', 'resume', 'kill', 'snapshot', 'restore', 'setMask', 'reset'].includes(m.method)) { const r = n[m.method](...(m.args || [])); if (m.reply) this.port.postMessage({ t: 'reply', token: m.reply, value: r === undefined ? null : r }); } }
      else if (m.t === 'state') this.port.postMessage({ t: 'state', state: this.engine.toJSON(), token: m.token });
    } catch (err) { this.port.postMessage({ t: 'error', message: String(err && err.message || err) }); }
  }
  process(inputs, outputs) {
    const out = outputs[0]; if (!out || !out[0]) return true;
    const L = out[0], R = out[1] || out[0], inp = inputs[0] || [];
    this.engine.process(L, R, L.length, inp[0] || null, inp[1] || inp[0] || null);
    if (++this.t % this.every === 0) { this.port.postMessage({ t: 'viz', viz: this.engine.viz(), events: this.engine.takeEvents() }); }
    return true;
  }
}
registerProcessor('bubu-noise', BubuNoise);
