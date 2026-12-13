// Base commune des effets et sources du laboratoire sonore : paramètres lissés à cadence de contrôle (32 échantillons),
// bornage de sécurité de la sortie, sur-échantillonnage ×2 pour les non-linéarités, utilitaires de mélange.
// JavaScript pur : s'exécute à l'identique dans Node (tests, rendu hors ligne) et dans l'AudioWorklet.
import { Params, rng, safe, clamp, lerp, DCBlock, Biquad } from './core.js';

export const CTL = 32;
const OUT_LIM = 8;

/**
 * Nœud DSP à paramètres lissés. Les sous-classes définissent :
 *   ctl(q)                       — recalcul des coefficients à partir des valeurs lissées q (appelé tous les 32 échantillons)
 *   run(iL, iR, oL, oR, o, m, q) — traitement de m échantillons à partir de l'indice o (en place possible : iL === oL)
 *   clear()                      — remise à zéro des états (reset)
 * Les paramètres continus (lin / exp) sont lissés (≈ 12 ms) : changer un réglage pendant la lecture ne produit ni clic ni saut.
 * Les paramètres discrets (int / choice / bool) s'appliquent immédiatement.
 */
export class FXNode {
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
export const mixd = (dry, wet, mix) => dry + (wet - dry) * mix;

/** Gain linéaire depuis un paramètre en dB (−60 ⇒ coupure complète). */
export const dbg = (db) => (db <= -59.9 ? 0 : 10 ** (db / 20));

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
export class Oversampler2 {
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
export class Env {
  constructor(sr, att = 0.002, rel = 0.08) { this.sr = sr; this.v = 0; this.set(att, rel); }
  set(att, rel) { this.ka = 1 - Math.exp(-1 / (att * this.sr)); this.kr = 1 - Math.exp(-1 / (rel * this.sr)); }
  process(x) { const a = x < 0 ? -x : x; this.v += (a - this.v) * (a > this.v ? this.ka : this.kr); return this.v; }
  reset() { this.v = 0; }
}

export { rng, safe, clamp, lerp, DCBlock, Biquad };
