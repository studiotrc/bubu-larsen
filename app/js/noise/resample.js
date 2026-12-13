// Conversion de fréquence d'échantillonnage (interpolation cubique de Catmull-Rom). Pur, identique Node/navigateur.
// Le Noise Generator suppose que les échantillons sont à la fréquence du moteur : tout échantillon importé passe par ici.
export function resample(x, from, to) {
  if (!x || from === to || !x.length) return x;
  const n = Math.max(1, Math.round(x.length * to / from)), out = new Float32Array(n), r = from / to, last = x.length - 1;
  // anti-repliement simple si on réduit : moyenne glissante sur la largeur du pas
  const src = r > 1.01 ? boxcar(x, Math.round(r)) : x;
  for (let i = 0; i < n; i++) {
    const p = i * r, k = Math.floor(p), f = p - k;
    const a = src[Math.max(0, k - 1)], b = src[Math.min(last, k)], c = src[Math.min(last, k + 1)], d = src[Math.min(last, k + 2)];
    out[i] = b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
  }
  return out;
}
function boxcar(x, w) { if (w < 2) return x; const o = new Float32Array(x.length), h = w >> 1; let s = 0, c = 0; const q = []; for (let i = 0; i < x.length + h; i++) { if (i < x.length) { s += x[i]; c++; } if (i - w >= 0 && i - w < x.length) { s -= x[i - w]; c--; } const j = i - h; if (j >= 0 && j < x.length) o[j] = s / Math.max(1, c); } void q; return o; }
export const resampleBuf = (d, to) => (d.sr === to ? d : { ...d, L: resample(d.L, d.sr, to), R: resample(d.R || d.L, d.sr, to), sr: to });
