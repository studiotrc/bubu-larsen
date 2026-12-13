// Noyau commun du moteur de sound design de BUBU LARSEN : utilitaires DSP purs, SANS dépendance ni accès au DOM / à Web Audio.
// Tout ce qui est dans app/js/noise/ s'exécute à l'identique dans Node (tests, rendu hors ligne) et dans l'AudioWorklet (temps réel).
// Contrat complet : docs/ENGINE-CONTRACT.md

export const TAU = Math.PI * 2;
export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const dbToLin = (db) => 10 ** (db / 20);
export const linToDb = (x) => 20 * Math.log10(Math.max(1e-9, x));
export const midiToHz = (m) => 440 * 2 ** ((m - 69) / 12);
export const hzToMidi = (f) => 69 + 12 * Math.log2(f / 440);
export const lerp = (a, b, t) => a + (b - a) * t;
/** Remplace NaN / ±Infinity par 0 et borne à ±lim : dernier rempart avant la sortie d'un module. */
export const safe = (x, lim = 16) => (x !== x ? 0 : x > lim ? lim : x < -lim ? -lim : x);

/** PRNG déterministe (xorshift32) → () => [0,1). La graine fait foi : même graine, même son. */
export function rng(seed = 1) {
  let s = (seed >>> 0) || 0x9e3779b9;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
/** Bruit gaussien approché (somme de 4 uniformes, centré, écart-type ≈ 0,58 → ramené à ≈ 1). */
export const gauss = (r) => (r() + r() + r() + r() - 2) * 1.732;

/** Lissage exponentiel d'un paramètre : aucun saut brutal (pas de « zipper noise », pas de clic). */
export class Smooth {
  constructor(v = 0, sr = 48000, ms = 12) { this.v = v; this.t = v; this.setTime(ms, sr); }
  setTime(ms, sr) { this.a = 1 - Math.exp(-1 / Math.max(1, (ms * 0.001) * sr)); }
  set(t) { this.t = t; }
  snap(v) { this.v = this.t = v; }
  next() { this.v += (this.t - this.v) * this.a; return this.v; }
}

/** Filtre biquad (Direct Form II transposée), coefficients RBJ. Types : lp hp bp notch peak lowshelf highshelf allpass. */
export class Biquad {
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
export class OnePole {
  constructor(sr = 48000, hz = 1000) { this.sr = sr; this.y = 0; this.setHz(hz); }
  setHz(hz) { this.a = 1 - Math.exp(-TAU * clamp(hz, 1, this.sr * 0.49) / this.sr); }
  process(x) { this.y += (x - this.y) * this.a; return this.y; }
  reset() { this.y = 0; }
}

/** Bloqueur de composante continue (≈ 10 Hz) : indispensable après toute distorsion asymétrique ou boucle de réinjection. */
export class DCBlock {
  constructor(sr = 48000, hz = 10) { this.r = 1 - TAU * hz / sr; this.x1 = 0; this.y1 = 0; }
  process(x) { const y = x - this.x1 + this.r * this.y1; this.x1 = x; this.y1 = y; return y; }
  reset() { this.x1 = this.y1 = 0; }
}

/** Ligne à retard circulaire, lecture fractionnaire (interpolation linéaire ou Hermite). */
export class DelayLine {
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
export const P = (id, label, min, max, def, o = {}) => ({ id, label, min, max, def, curve: 'lin', unit: '', ...o });
export const PCHOICE = (id, label, choices, def = 0, o = {}) => ({ id, label, min: 0, max: choices.length - 1, def, curve: 'choice', choices, unit: '', ...o });
export const PBOOL = (id, label, def = 0, o = {}) => ({ id, label, min: 0, max: 1, def, curve: 'bool', unit: '', ...o });

/** valeur → position normalisée 0..1 (pour les curseurs, les macros, la modulation) */
export function toNorm(d, v) {
  v = clamp(v, d.min, d.max);
  if (d.max === d.min) return 0;
  if (d.curve === 'exp') return Math.log(v / d.min) / Math.log(d.max / d.min);
  return (v - d.min) / (d.max - d.min);
}
/** position normalisée 0..1 → valeur (arrondie pour int / choice / bool) */
export function fromNorm(d, t) {
  t = clamp(t, 0, 1);
  let v = d.curve === 'exp' ? d.min * (d.max / d.min) ** t : d.min + (d.max - d.min) * t;
  if (d.curve === 'int' || d.curve === 'choice' || d.curve === 'bool') v = Math.round(v);
  return v;
}
export const defaults = (defs) => Object.fromEntries(defs.map((d) => [d.id, d.def]));
/** Valeur sûre pour un paramètre : bornée, entière si besoin, `def` si non numérique. */
export function coerce(d, v) {
  v = Number(v);
  if (!Number.isFinite(v)) return d.def;
  v = clamp(v, d.min, d.max);
  return d.curve === 'int' || d.curve === 'choice' || d.curve === 'bool' ? Math.round(v) : v;
}

/** Modèle de base : stocke les valeurs courantes (`this.p`) validées par les définitions. */
export class Params {
  constructor(defs) { this.defs = defs; this.byId = Object.fromEntries(defs.map((d) => [d.id, d])); this.p = defaults(defs); }
  set(id, v) { const d = this.byId[id]; if (!d) return false; this.p[id] = coerce(d, v); return true; }
  get(id) { return this.p[id]; }
}
