// Rendu thermique des analyseurs : rampe « incandescente » (silence noir-violet → crêtes jaune quasi blanc),
// spectre avec rémanence (traînée floue) et spectrogramme. Pur rendu : les valeurs viennent des modules d'analyse.
import { h } from '../lib/dom.js';

const STOPS = [
  [0.00, [17, 16, 15]],     // silence (charbon)
  [0.12, [30, 8, 58]],      // indigo profond
  [0.30, [92, 20, 112]],    // violet
  [0.50, [182, 36, 96]],    // magenta-cramoisi
  [0.68, [240, 74, 38]],    // rouge-orange
  [0.82, [252, 162, 42]],   // orange
  [0.93, [255, 228, 92]],   // jaune
  [1.00, [255, 250, 226]],  // crête d'énergie (blanc chaud)
];

/** t ∈ [0,1] → [r,g,b] */
export function thermalRGB(t) {
  t = Math.min(1, Math.max(0, t));
  for (let i = 1; i < STOPS.length; i++) {
    if (t <= STOPS[i][0]) {
      const [t0, c0] = STOPS[i - 1], [t1, c1] = STOPS[i];
      const u = (t - t0) / (t1 - t0);
      return [c0[0] + (c1[0] - c0[0]) * u, c0[1] + (c1[1] - c0[1]) * u, c0[2] + (c1[2] - c0[2]) * u].map(Math.round);
    }
  }
  return STOPS[STOPS.length - 1][1].slice();
}
export const thermalCSS = (t, a = 1) => { const [r, g, b] = thermalRGB(t); return a >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${a})`; };

let lut = null;
/** Table de 256 couleurs RGBA (Uint32 little-endian) pour écrire des ImageData sans calcul par pixel. */
export function thermalLUT() {
  if (lut) return lut;
  lut = new Uint32Array(256);
  for (let i = 0; i < 256; i++) { const [r, g, b] = thermalRGB(i / 255); lut[i] = (255 << 24) | (b << 16) | (g << 8) | r; }
  return lut;
}

const MONO = '12px "Anonymous Pro", ui-monospace, monospace';

function prep(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 300, hgt = canvas.clientHeight || 120;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hgt * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(hgt * dpr); canvas.__trail = null; }
  const c = canvas.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { c, w, h: hgt };
}

/**
 * Spectre en barres thermiques avec rémanence.
 * values : dB par bande ; minDb..maxDb : plage affichée ; decay : persistance (0 = aucune, 0.9 = longue traînée)
 * Appelé à chaque image en temps réel : l'état de traînée vit sur le canvas. Axes et graduations dB en monospace.
 */
export function drawSpectrum(canvas, values, { minDb = -90, maxDb = 0, decay = 0.88, gridDb = 18, ghost = true } = {}) {
  const { c, w, h: H } = prep(canvas);
  const n = values.length;
  const trail = (canvas.__trail && canvas.__trail.length === n) ? canvas.__trail : (canvas.__trail = new Float32Array(n).fill(minDb));
  const norm = (db) => Math.min(1, Math.max(0, (db - minDb) / (maxDb - minDb)));
  c.fillStyle = '#11100F'; c.fillRect(0, 0, w, H);
  // grille et graduations dB
  c.lineWidth = 1; c.font = MONO; c.textBaseline = 'top';
  for (let db = maxDb; db >= minDb; db -= gridDb) {
    const y = Math.round((1 - norm(db)) * (H - 1)) + 0.5;
    c.strokeStyle = '#24221F'; c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke();
    c.fillStyle = '#89847B'; c.fillText(`${db}`, 3, Math.min(H - 12, y + 2));
  }
  const bw = w / n;
  // 1) traînée fantôme : aura floue à la couleur de la crête passée
  for (let i = 0; i < n; i++) {
    const cur = values[i];
    trail[i] = cur >= trail[i] ? cur : minDb + (trail[i] - minDb) * decay;
  }
  if (ghost) {
    c.save();
    c.globalCompositeOperation = 'lighter';
    for (let i = 0; i < n; i++) {
      const t = norm(trail[i]);
      if (t < 0.02) continue;
      const hh = t * (H - 2);
      c.shadowColor = thermalCSS(t, 0.9); c.shadowBlur = 10;
      c.fillStyle = thermalCSS(t * 0.85, 0.28);
      c.fillRect(i * bw - 1, H - hh - 2, bw + 2, hh + 2);
    }
    c.restore();
  }
  // 2) tracé net : barres franches, couleur selon l'énergie
  for (let i = 0; i < n; i++) {
    const t = norm(values[i]);
    if (t <= 0) continue;
    const hh = Math.max(1, t * (H - 2));
    c.fillStyle = thermalCSS(Math.min(1, t * 1.05));
    c.fillRect(i * bw, H - hh - 1, Math.max(1, bw - 1), hh);
  }
  c.strokeStyle = '#89847B'; c.beginPath(); c.moveTo(0, H - 0.5); c.lineTo(w, H - 0.5); c.stroke();
}
export const resetTrail = (canvas) => { canvas.__trail = null; };

/**
 * Spectrogramme : frames = tableau de Float32Array (dB par bin, bas → haut), dessiné de gauche (début) à droite (fin),
 * fréquences basses en bas. minDb..maxDb → rampe thermique.
 */
export function drawSpectrogram(canvas, frames, { minDb = -90, maxDb = -10, playhead = null } = {}) {
  const { c, w, h: H } = prep(canvas);
  c.fillStyle = '#11100F'; c.fillRect(0, 0, w, H);
  if (!frames?.length) return;
  const dpr = window.devicePixelRatio || 1;
  const pw = Math.max(1, Math.round(w * dpr)), ph = Math.max(1, Math.round(H * dpr));
  const img = c.createImageData(pw, ph);
  const px = new Uint32Array(img.data.buffer);
  const L = thermalLUT();
  const bins = frames[0].length;
  for (let x = 0; x < pw; x++) {
    const fr = frames[Math.min(frames.length - 1, Math.floor((x / pw) * frames.length))];
    for (let y = 0; y < ph; y++) {
      const bin = Math.min(bins - 1, Math.floor(((ph - 1 - y) / ph) * bins));
      const t = (fr[bin] - minDb) / (maxDb - minDb);
      px[y * pw + x] = L[Math.max(0, Math.min(255, Math.round(t * 255)))];
    }
  }
  c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.putImageData(img, 0, 0); c.restore();
  if (playhead != null) { c.fillStyle = '#F396C0'; c.fillRect(Math.round(playhead * w), 0, 1, H); }
}

/** Enveloppe prête à l'emploi pour une page : canvas thermique redessiné à chaque redimensionnement. */
export function thermalSpectrum(values, { height = 140, minDb = -60, maxDb = 0, label = 'Spectre moyen', gridDb = 12, decay = 0 } = {}) {
  const canvas = h('canvas', { 'aria-hidden': 'true' });
  const box = h('div', { class: 'bars bars--thermal', style: { height: `${height}px` }, role: 'img', 'aria-label': label }, canvas);
  const paint = () => { canvas.__trail = null; drawSpectrum(canvas, values, { minDb, maxDb, gridDb, decay, ghost: true }); };
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(paint).observe(canvas); else requestAnimationFrame(paint);
  return box;
}
