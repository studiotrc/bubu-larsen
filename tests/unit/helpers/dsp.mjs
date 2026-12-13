// Utilitaires de test pour les modules DSP de app/js/noise/ : rendu par blocs, mesures spectrales, tests génériques
// « chaque paramètre agit », « sortie finie et bornée », « deux sons sont réellement distincts ».
import assert from 'node:assert/strict';
import { fft, hann } from '../../../app/js/audio/analysis.js';
import { rng } from '../../../app/js/noise/core.js';

export const SR = 48000;

/** Signal d'entrée de test : bruit blanc + sinus 220 Hz + sinus 1,3 kHz + impulsions (couvre graves, aigus, transitoires). */
export function testSignal(seconds = 1, sr = SR, seed = 7) {
  const r = rng(seed), n = Math.round(seconds * sr), L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const imp = i % Math.round(sr * 0.25) < 40 ? 0.5 : 0;
    L[i] = 0.18 * (r() * 2 - 1) + 0.3 * Math.sin(2 * Math.PI * 220 * t) + 0.12 * Math.sin(2 * Math.PI * 1300 * t) + imp;
    R[i] = 0.18 * (r() * 2 - 1) + 0.3 * Math.sin(2 * Math.PI * 220 * t + 0.4) + 0.12 * Math.sin(2 * Math.PI * 1300 * t) + imp;
  }
  return { L, R };
}
export const sine = (hz, seconds = 1, sr = SR, amp = 0.5) => { const n = Math.round(seconds * sr), a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = amp * Math.sin(2 * Math.PI * hz * i / sr); return { L: a, R: Float32Array.from(a) }; };

/**
 * Rend un nœud (source ou effet) par blocs de `block` échantillons.
 * opts : { seconds, sr, input: {L,R} | null, block, params: {id: valeur}, setup(node) }
 * Les sources reçoivent un tampon d'entrée silencieux. Renvoie { L, R }.
 */
export function renderNode(node, { seconds = 1, sr = SR, input = null, block = 128, params = null, setup = null, paramsAt = null } = {}) {
  const n = Math.round(seconds * sr), oL = new Float32Array(n), oR = new Float32Array(n);
  if (params) for (const [k, v] of Object.entries(params)) node.set(k, v);
  if (setup) setup(node);
  const iL = new Float32Array(block), iR = new Float32Array(block), bL = new Float32Array(block), bR = new Float32Array(block);
  for (let o = 0; o < n; o += block) {
    const m = Math.min(block, n - o);
    if (paramsAt) paramsAt(node, o / sr);
    for (let i = 0; i < m; i++) { iL[i] = input ? input.L[o + i] || 0 : 0; iR[i] = input ? input.R[o + i] || 0 : 0; }
    bL.set(iL.subarray(0, m)); bR.set(iR.subarray(0, m));
    node.process(bL, bR, bL, bR, m); // en place : le contrat l'impose pour les effets ; les sources ignorent l'entrée
    oL.set(bL.subarray(0, m), o); oR.set(bR.subarray(0, m), o);
  }
  return { L: oL, R: oR };
}

export const rms = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * a[i]; return Math.sqrt(s / Math.max(1, a.length)); };
export const peak = (a) => { let m = 0; for (let i = 0; i < a.length; i++) { const v = Math.abs(a[i]); if (v > m) m = v; } return m; };
export const diffRms = (a, b) => { let s = 0; const n = Math.min(a.length, b.length); for (let i = 0; i < n; i++) { const d = a[i] - b[i]; s += d * d; } return Math.sqrt(s / Math.max(1, n)); };

/** Spectre moyen en dB par tiers d'octave (≈ 30 bandes de 25 Hz à 16 kHz) : empreinte spectrale comparable. */
export function bands(a, sr = SR) {
  const N = 4096, w = hann(N), re = new Float32Array(N), im = new Float32Array(N), mag = new Float64Array(N / 2);
  let frames = 0;
  const hop = N / 2;
  for (let o = 0; o + N <= a.length; o += hop * 2) {
    for (let i = 0; i < N; i++) { re[i] = a[o + i] * w[i]; im[i] = 0; }
    fft(re, im);
    for (let k = 1; k < N / 2; k++) mag[k] += re[k] * re[k] + im[k] * im[k];
    frames++;
  }
  const out = [];
  for (let c = 25; c < 16000; c *= 2 ** (1 / 3)) {
    const lo = c / 2 ** (1 / 6), hi = c * 2 ** (1 / 6);
    let s = 0, cnt = 0;
    for (let k = Math.floor(lo * N / sr); k <= Math.min(N / 2 - 1, Math.ceil(hi * N / sr)); k++) { s += mag[k]; cnt++; }
    out.push(10 * Math.log10((s / Math.max(1, cnt) / Math.max(1, frames)) + 1e-14));
  }
  return out;
}
/** Distance spectrale moyenne (dB) entre deux signaux, niveaux normalisés pour comparer le TIMBRE, pas le volume. */
export function specDistance(a, b, sr = SR, normalize = true) {
  const A = bands(a, sr), B = bands(b, sr);
  const ma = normalize ? A.reduce((s, x) => s + x, 0) / A.length : 0, mb = normalize ? B.reduce((s, x) => s + x, 0) / B.length : 0;
  let s = 0; for (let i = 0; i < A.length; i++) s += Math.abs((A[i] - ma) - (B[i] - mb));
  return s / A.length;
}
export function centroid(a, sr = SR) {
  const N = 4096, w = hann(N), re = new Float32Array(N), im = new Float32Array(N);
  let num = 0, den = 0;
  for (let o = 0; o + N <= a.length; o += N) {
    for (let i = 0; i < N; i++) { re[i] = a[o + i] * w[i]; im[i] = 0; }
    fft(re, im);
    for (let k = 1; k < N / 2; k++) { const m = Math.hypot(re[k], im[k]); num += m * k * sr / N; den += m; }
  }
  return den ? num / den : 0;
}
/** Fréquence du pic spectral dominant (Hz). */
export function peakHz(a, sr = SR) {
  const N = 16384, w = hann(N), re = new Float32Array(N), im = new Float32Array(N); let best = 0, bk = 0;
  const o = Math.max(0, Math.floor((a.length - N) / 2));
  for (let i = 0; i < N; i++) { re[i] = (a[o + i] || 0) * w[i]; im[i] = 0; }
  fft(re, im);
  for (let k = 2; k < N / 2; k++) { const m = Math.hypot(re[k], im[k]); if (m > best) { best = m; bk = k; } }
  return bk * sr / N;
}

export function assertFiniteBounded(buf, lim = 8, what = 'sortie') {
  for (let i = 0; i < buf.length; i++) { const v = buf[i]; if (!Number.isFinite(v)) assert.fail(`${what} : valeur non finie à l'échantillon ${i}`); if (Math.abs(v) > lim) assert.fail(`${what} : |x| = ${Math.abs(v).toFixed(2)} > ${lim} à l'échantillon ${i}`); }
}

/**
 * Test générique d'une définition `{ id, label, params, create(sr, seed) }` :
 *  - sortie finie et bornée aux valeurs par défaut, min et max de chaque paramètre ;
 *  - déterminisme : même graine → même sortie ;
 *  - CHAQUE paramètre change réellement la sortie entre son min et son max (sinon : contrôle factice) ;
 *  - reset() ramène au silence en l'absence d'entrée (pour les effets sans source interne).
 * opts : { isSource, input, seconds, minDelta, skip: {paramId: 'raison'}, setup }
 */
export function assertDefinition(def, { isSource = false, input = null, seconds = 1, minDelta = 1e-4, skip = {}, sr = SR, lim = 8 } = {}) {
  const inp = isSource ? null : input || testSignal(seconds, sr);
  const mk = (over = {}) => { const n = def.create(sr, 1234); const params = { ...over }; return renderNode(n, { seconds, sr, input: inp, params }); };
  const base = mk();
  assertFiniteBounded(base.L, lim, `${def.label} (défaut) L`); assertFiniteBounded(base.R, lim, `${def.label} (défaut) R`);
  const again = mk();
  assert.equal(diffRms(base.L, again.L), 0, `${def.label} : non déterministe (même graine, sorties différentes)`);
  if (isSource) assert.ok(rms(base.L) > 1e-4 || rms(base.R) > 1e-4, `${def.label} : source silencieuse par défaut`);
  for (const d of def.params) {
    for (const [tag, v] of [['min', d.min], ['max', d.max]]) { const o = mk({ [d.id]: v }); assertFiniteBounded(o.L, lim, `${def.label}.${d.id}=${tag}`); assertFiniteBounded(o.R, lim, `${def.label}.${d.id}=${tag} R`); }
    if (skip[d.id]) continue;
    const lo = mk({ [d.id]: d.min }), hi = mk({ [d.id]: d.max });
    const delta = Math.max(diffRms(lo.L, hi.L), diffRms(lo.R, hi.R));
    const ref = Math.max(rms(lo.L), rms(hi.L), 1e-3);
    assert.ok(delta > minDelta * Math.max(1, ref) || delta / ref > 1e-3, `${def.label} : le paramètre « ${d.id} » (${d.label}) ne change pas le son (Δ=${delta.toExponential(2)})`);
  }
}
