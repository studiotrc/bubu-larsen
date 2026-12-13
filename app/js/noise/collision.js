// SONIC COLLISION : deux sources (chacune avec son propre traitement) qui se percutent. DSP hors ligne, pur, identique Node/navigateur.
// Modes : RING (modulation en anneau A×B), INTERFERENCE (A + B inversé et retardé : annulations de phase, battements),
//         SUM/DIFF (A+B à gauche, A−B à droite), ENVELOPPE (l'enveloppe de B module A), SPECTRAL (module de A, phase de B).
import { Engine } from './engine.js';
import { FFT } from './stft.js';

export const COLLISION_MODES = {
  ring: { label: 'RING', hint: 'A × B : somme et différence de toutes les fréquences.' },
  interference: { label: 'INTERFÉRENCE', hint: 'A + B inversé et retardé : annulations de phase et battements.' },
  sumdiff: { label: 'SOMME / DIFFÉRENCE', hint: 'A+B à gauche, A−B à droite : ce que A et B ont en commun disparaît à droite.' },
  envelope: { label: 'ENVELOPPE', hint: 'L’énergie de B ouvre et ferme A.' },
  spectral: { label: 'SPECTRAL', hint: 'Spectre de A, phase de B.' },
};
const rmsOf = (x) => { let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * x[i]; return Math.sqrt(s / Math.max(1, x.length)); };
const pad = (x, n) => { if (x.length === n) return x; const o = new Float32Array(n); o.set(x.subarray(0, Math.min(n, x.length))); return o; };

/** Rend un côté : state (JSON Engine, éventuellement avec une source 'sample' remplie par `sample`) → { L, R, sr }. */
export function renderSide(state, seconds, { sr = 48000, sample = null, tail = 0.5 } = {}) {
  const e = Engine.fromJSON(JSON.parse(JSON.stringify(state)), sr);
  if (sample) { const s = e.sources.find((x) => x.type === 'sample'); if (s) e.setSample(s.id, sample.L, sample.R || sample.L, true); }
  const o = e.render(seconds, { tail }); return { L: o.L, R: o.R, sr };
}

function envelope(x, sr, ms = 12) { const k = 1 - Math.exp(-1 / (sr * ms / 1000)), e = new Float32Array(x.length); let v = 0; for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); v += (a - v) * (a > v ? Math.min(1, k * 6) : k); e[i] = v; } return e; }

/**
 * A, B : { L, R, sr }. opts : mode, amount 0…1 (force de la collision), mix 0…1 (0 = A+B secs, 1 = collision pure), offsetMs (interférence), seed.
 * Renvoie { L, R, sr } de la durée du plus long ; le RING est recalé au niveau moyen des entrées, tout est limité à −0,4 dB.
 */
export function collide(A, B, { mode = 'ring', amount = 0.7, mix = 1, offsetMs = 3, } = {}) {
  const sr = A.sr, n = Math.max(A.L.length, B.L.length);
  const aL = pad(A.L, n), aR = pad(A.R || A.L, n), bL = pad(B.L, n), bR = pad(B.R || B.L, n);
  const oL = new Float32Array(n), oR = new Float32Array(n);
  const dry = (i) => [aL[i] + bL[i], aR[i] + bR[i]];
  if (mode === 'ring') {
    const ra = Math.max(1e-6, rmsOf(aL)), rb = Math.max(1e-6, rmsOf(bL));
    for (let i = 0; i < n; i++) { const [dl, dr] = dry(i); const k = amount / Math.sqrt(ra * rb) * Math.sqrt((ra + rb) / 2) ; oL[i] = (1 - mix) * dl + mix * ((1 - amount) * dl + k * aL[i] * bL[i] * Math.max(ra, rb)); oR[i] = (1 - mix) * dr + mix * ((1 - amount) * dr + k * aR[i] * bR[i] * Math.max(ra, rb)); }
  } else if (mode === 'interference') {
    const d = Math.max(1, Math.round(sr * offsetMs / 1000));
    for (let i = 0; i < n; i++) { const [dl, dr] = dry(i); const j = i - d; const xl = aL[i] - amount * (j >= 0 ? bL[j] : 0) + (1 - amount) * bL[i], xr = aR[i] - amount * (j >= 0 ? bR[j] : 0) + (1 - amount) * bR[i]; oL[i] = (1 - mix) * dl + mix * xl; oR[i] = (1 - mix) * dr + mix * xr; }
  } else if (mode === 'sumdiff') {
    for (let i = 0; i < n; i++) { const [dl, dr] = dry(i); const m = aL[i] + bL[i], s = aL[i] - bL[i] * amount - bL[i] * (1 - amount) * 0; oL[i] = (1 - mix) * dl + mix * m; oR[i] = (1 - mix) * dr + mix * (aR[i] - bR[i] * (0.4 + 0.6 * amount)); void s; }
  } else if (mode === 'envelope') {
    const eb = envelope(bL, sr), pk = Math.max(1e-6, Math.max(...eb));
    for (let i = 0; i < n; i++) { const g = (1 - amount) + amount * Math.min(1, eb[i] / pk * 1.5); const [dl, dr] = dry(i); oL[i] = (1 - mix) * dl + mix * (aL[i] * g + bL[i] * 0.25 * (1 - amount)); oR[i] = (1 - mix) * dr + mix * (aR[i] * g + bR[i] * 0.25 * (1 - amount)); }
  } else if (mode === 'spectral') {
    const N = 2048, H = 512, fft = new FFT(N), win = new Float64Array(N);
    for (let i = 0; i < N; i++) win[i] = Math.sqrt(0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
    // Module de a, phase de b (interpolée par `amount`) ; analyse/synthèse à recouvrement 75 %, fenêtre racine de Hann.
    const proc = (a, b) => {
      const out = new Float32Array(a.length), ar = new Float64Array(N), ai = new Float64Array(N), br = new Float64Array(N), bi = new Float64Array(N);
      for (let o = -N + H; o < a.length; o += H) {
        for (let i = 0; i < N; i++) { const j = o + i, w = win[i], x = j >= 0 && j < a.length ? a[j] : 0, y = j >= 0 && j < b.length ? b[j] : 0; ar[i] = x * w; ai[i] = 0; br[i] = y * w; bi[i] = 0; }
        fft.transform(ar, ai); fft.transform(br, bi);
        for (let k = 0; k < N; k++) { const ma = Math.hypot(ar[k], ai[k]), mb = Math.hypot(br[k], bi[k]); const pa = Math.atan2(ai[k], ar[k]), pb = mb > 1e-9 ? Math.atan2(bi[k], br[k]) : pa; const ph = pa + amount * (pb - pa); ar[k] = ma * Math.cos(ph); ai[k] = ma * Math.sin(ph); }
        fft.transform(ar, ai, true);
        for (let i = 0; i < N; i++) { const j = o + i; if (j >= 0 && j < out.length) out[j] += ar[i] * win[i] * 0.5; }
      }
      return out;
    };
    const sL = proc(aL, bL), sR = proc(aR, bR);
    for (let i = 0; i < n; i++) { const [dl, dr] = dry(i); oL[i] = (1 - mix) * dl + mix * (sL[i] || 0); oR[i] = (1 - mix) * dr + mix * (sR[i] || 0); }
  } else throw new Error('Mode de collision inconnu : ' + mode);
  const target = (rmsOf(aL) + rmsOf(bL)) / 2, got = Math.max(1e-9, rmsOf(oL));
  const g = mode === 'ring' && got > 1e-9 ? Math.min(8, target / got) : 1; // seul le RING change fortement de niveau ; les annulations de phase restent des annulations
  let pk = 0; for (let i = 0; i < n; i++) { oL[i] *= g; oR[i] *= g; pk = Math.max(pk, Math.abs(oL[i]), Math.abs(oR[i])); }
  if (pk > 0.95) { const k = 0.95 / pk; for (let i = 0; i < n; i++) { oL[i] *= k; oR[i] *= k; } }
  return { L: oL, R: oR, sr };
}
