// Briques d'interface du Noise Generator : contrôles générés depuis les définitions de paramètres, éditeur de masque spectral,
// jauges et visualisations (uniquement des données RÉELLES : analyseur de la sortie, mesures du limiteur, état des modulateurs).
import { h } from '../lib/dom.js';
import { fromNorm, toNorm } from '../noise/core.js';
import { thermalCSS, thermalRGB } from './thermal.js';
import { BANDS, hzOfBand } from '../noise/spectral.js';

export const fmtParam = (d, v) => {
  if (d.curve === 'choice') return d.choices[v] ?? String(v);
  if (d.curve === 'bool') return v ? 'OUI' : 'NON';
  const a = Math.abs(v); const s = d.curve === 'int' ? String(Math.round(v)) : a >= 1000 ? v.toFixed(0) : a >= 100 ? v.toFixed(1) : a >= 10 ? v.toFixed(2) : v.toFixed(3);
  return d.unit ? `${s} ${d.unit}` : s;
};

/** Contrôle d'un paramètre : curseur (lin / exp / int), liste (choice) ou bouton (bool). onChange(valeur naturelle). */
export function paramControl(d, value, onChange, { locked = false } = {}) {
  const val = h('span', { class: 'nz-val mono' }, fmtParam(d, value));
  let input;
  if (d.curve === 'choice') {
    input = h('select', { 'aria-label': d.label, onchange: (e) => { const v = Number(e.target.value); val.textContent = ''; onChange(v); } }, d.choices.map((c, i) => h('option', { value: i }, c)));
    input.value = String(value);
  } else if (d.curve === 'bool') {
    input = h('button', { type: 'button', class: 'btn btn--sm nz-toggle', 'aria-pressed': String(!!value), onclick: () => { const nv = input.getAttribute('aria-pressed') === 'true' ? 0 : 1; input.setAttribute('aria-pressed', String(!!nv)); input.textContent = nv ? 'OUI' : 'NON'; onChange(nv); } }, value ? 'OUI' : 'NON');
  } else {
    input = h('input', { type: 'range', min: 0, max: 1000, step: 1, value: Math.round(toNorm(d, value) * 1000), 'aria-label': d.label, oninput: (e) => { const v = fromNorm(d, Number(e.target.value) / 1000); val.textContent = fmtParam(d, v); onChange(v); } });
  }
  const wrap = h('div', { class: 'nz-param' + (locked ? ' is-locked' : '') }, h('div', { class: 'nz-param__head' }, h('span', { class: 'label' }, d.label), d.curve === 'choice' || d.curve === 'bool' ? '' : val), input);
  wrap.refresh = (v) => { if (d.curve === 'choice') input.value = String(v); else if (d.curve === 'bool') { input.setAttribute('aria-pressed', String(!!v)); input.textContent = v ? 'OUI' : 'NON'; } else { input.value = Math.round(toNorm(d, v) * 1000); val.textContent = fmtParam(d, v); } };
  return wrap;
}

/** Curseur simple en dB / unités libres (niveaux, master). */
export function sliderField(label, { min, max, value, step = 0.1, unit = '', onChange, fmt }) {
  const val = h('span', { class: 'nz-val mono' }, fmt ? fmt(value) : `${(+value).toFixed(1)} ${unit}`);
  const input = h('input', { type: 'range', min, max, step, value, 'aria-label': label, oninput: (e) => { const v = Number(e.target.value); val.textContent = fmt ? fmt(v) : `${v.toFixed(1)} ${unit}`; onChange(v); } });
  const w = h('div', { class: 'nz-param' }, h('div', { class: 'nz-param__head' }, h('span', { class: 'label' }, label), val), input);
  w.set = (v) => { input.value = v; val.textContent = fmt ? fmt(v) : `${(+v).toFixed(1)} ${unit}`; };
  return w;
}

const canvasPrep = (c) => { const r = c.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1); const w = Math.max(10, Math.round(r.width * dpr)), H = Math.max(10, Math.round(r.height * dpr)); if (c.width !== w || c.height !== H) { c.width = w; c.height = H; } const g = c.getContext('2d'); return { g, w, H }; };

/** Jauges : crête G/D, RMS, réduction de gain du limiteur, plafond. m = host.viz.meters. */
export function drawMeters(canvas, m, ceilingDb) {
  const { g, w, H } = canvasPrep(canvas); g.fillStyle = '#11100F'; g.fillRect(0, 0, w, H);
  const db = (x) => 20 * Math.log10(Math.max(1e-6, x)), pos = (d) => Math.min(1, Math.max(0, (d + 60) / 60));
  const rows = [['G', m?.peakL, m?.rmsL], ['D', m?.peakR, m?.rmsR]]; const rh = (H - 22) / 2;
  g.font = `${Math.round(H * 0.16)}px "Anonymous Pro", monospace`; g.textBaseline = 'middle';
  rows.forEach(([lab, pk, rms], i) => {
    const y = 4 + i * (rh + 4); g.fillStyle = '#24221F'; g.fillRect(24, y, w - 28, rh);
    const rp = pos(db(rms || 0)), pp = pos(db(pk || 0));
    for (let x = 0; x < (w - 28) * rp; x += 3) { g.fillStyle = thermalCSS(Math.min(1, 0.2 + x / (w - 28) * 0.8)); g.fillRect(24 + x, y, 2, rh); }
    g.fillStyle = '#F7F3E9'; g.fillRect(24 + (w - 28) * pp - 2, y, 3, rh); g.fillStyle = '#89847B'; g.fillText(lab, 6, y + rh / 2);
  });
  const cx = 24 + (w - 28) * pos(ceilingDb); g.strokeStyle = '#E9E5DC'; g.lineWidth = 2; g.setLineDash([6, 4]); g.beginPath(); g.moveTo(cx, 0); g.lineTo(cx, H - 18); g.stroke(); g.setLineDash([]);
  const gr = m ? -db(m.gr) : 0; g.fillStyle = gr > 0.3 ? thermalCSS(0.68) : '#34312C'; g.fillRect(24, H - 14, Math.min(w - 28, (gr / 18) * (w - 28)) + 2, 10); g.fillStyle = '#89847B'; g.fillText(gr > 0.3 ? `LIMITEUR −${gr.toFixed(1)} dB` : 'LIMITEUR', 28 + (gr > 0.3 ? 4 : 0) + Math.min(w * 0.3, (gr / 18) * (w - 28)), H - 9);
}

/**
 * Spectrogramme thermique en temps réel (données de l'AnalyserNode de la sortie) : le temps défile de droite à gauche,
 * fréquences en échelle logarithmique (graves en bas), énergie en rampe thermique (noir → violet → rouge → orange → jaune).
 */
export function spectrogramView({ height = 200 } = {}) {
  const cv = h('canvas', { class: 'nz-cv nz-cv--spg', height, 'aria-label': 'Spectrogramme de la sortie en temps réel' });
  const FMIN = 30, FMAX = 18000, DB0 = -100, DB1 = -18;
  const ticks = [50, 100, 200, 500, 1000, 2000, 5000, 10000, 15000].map((f) => { const y = (1 - Math.log(f / FMIN) / Math.log(FMAX / FMIN)) * 100; return h('span', { class: 'nz-spg__tick mono', style: { top: `calc(${y}% - 7px)` } }, f >= 1000 ? `${f / 1000}k` : String(f)); });
  const wrap = h('div', { class: 'nz-spg' }, cv, ...ticks, h('span', { class: 'nz-spg__scale mono' }, 'dB'));
  const lut = new Uint8ClampedArray(256 * 4); for (let i = 0; i < 256; i++) { const [r, g, b] = thermalRGB(i / 255); lut.set([r, g, b, 255], i * 4); }
  let buf = null, bins = null, yBin = null, last = 0;
  wrap.clear = () => { const g = cv.getContext('2d'); g.fillStyle = '#11100F'; g.fillRect(0, 0, cv.width, cv.height); };
  wrap.step = (analyser, sr) => {
    const r = cv.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1); const w = Math.max(10, Math.round(r.width * dpr)), H = Math.max(10, Math.round(r.height * dpr));
    if (cv.width !== w || cv.height !== H) { cv.width = w; cv.height = H; wrap.clear(); yBin = null; }
    const g = cv.getContext('2d'); if (!analyser) return;
    const now = performance.now(); if (now - last < 28) return; last = now; const step = Math.max(1, Math.round(dpr * 2));
    const n = analyser.frequencyBinCount; if (!buf || buf.length !== n) buf = new Float32Array(n); analyser.getFloatFrequencyData(buf);
    if (!yBin || yBin.length !== H) { yBin = new Float32Array(H); for (let y = 0; y < H; y++) yBin[y] = FMIN * (FMAX / FMIN) ** (1 - y / (H - 1)) * 2 * n / sr; }
    g.drawImage(cv, -step, 0); const img = g.createImageData(step, H);
    for (let y = 0; y < H; y++) { const k = Math.min(n - 1, Math.max(0, Math.round(yBin[y]))); let db = buf[k]; if (yBin[y] < 1.5 && k + 1 < n) db = Math.max(db, buf[k + 1]); const t = Math.min(1, Math.max(0, (db - DB0) / (DB1 - DB0))); const c = Math.round(t * 255) * 4; for (let x = 0; x < step; x++) img.data.set(lut.subarray(c, c + 4), (y * step + x) * 4); }
    g.putImageData(img, w - step, 0);
  };
  return wrap;
}
/** Oscilloscope de la sortie (forme d'onde réelle). */
export function drawScope(canvas, analyser) {
  const { g, w, H } = canvasPrep(canvas); g.fillStyle = '#11100F'; g.fillRect(0, 0, w, H); g.strokeStyle = '#34312C'; g.lineWidth = 1; g.beginPath(); g.moveTo(0, H / 2); g.lineTo(w, H / 2); g.stroke();
  if (!analyser) return; const n = analyser.fftSize, buf = new Float32Array(n); analyser.getFloatTimeDomainData(buf); const win = 1536;
  let s = 0; for (let i = 1; i < n - win - 1; i++) if (buf[i - 1] < 0 && buf[i] >= 0) { s = i; break; }
  g.strokeStyle = '#E9E5DC'; g.lineWidth = 2; g.beginPath(); for (let x = 0; x < w; x++) { const v = buf[s + Math.floor(x / w * (win - 1))] || 0; const y = H / 2 - v * H * 0.45; x ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke();
}
/** Courbe de transfert d'une distorsion (curve : 65 points de −1 à 1). */
export function drawCurve(canvas, curve) {
  const { g, w, H } = canvasPrep(canvas); g.fillStyle = '#11100F'; g.fillRect(0, 0, w, H); g.strokeStyle = '#34312C'; g.lineWidth = 1; g.beginPath(); g.moveTo(0, H / 2); g.lineTo(w, H / 2); g.moveTo(w / 2, 0); g.lineTo(w / 2, H); g.stroke();
  if (!curve) return; g.strokeStyle = '#E9E5DC'; g.lineWidth = 2.5; g.beginPath(); curve.forEach((v, i) => { const x = i / (curve.length - 1) * w, y = H / 2 - Math.max(-1.6, Math.min(1.6, v)) * H * 0.3; i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke();
}
/** Valeur d'un modulateur (−1…1) en barre centrée. */
export function modBar() { const fill = h('i', { class: 'nz-modfill' }); const el = h('div', { class: 'nz-modbar', 'aria-hidden': 'true' }, fill); el.set = (v) => { const p = Math.max(-1, Math.min(1, v)); fill.style.left = (p < 0 ? 50 + p * 50 : 50) + '%'; fill.style.width = Math.abs(p) * 50 + '%'; }; return el; }

/** Éditeur de masque spectral : on dessine le gain (0…2) de 64 bandes ; le tracé est envoyé au moteur et AGIT sur le signal. */
export function maskEditor({ mask, onChange, getMag }) {
  const cv = h('canvas', { class: 'nz-mask', height: 150, 'aria-label': 'Masque spectral dessiné : gain par bande de fréquences', role: 'img' }); let cur = Float32Array.from(mask || new Float32Array(BANDS).fill(1)); let drawing = false, erase = false, alive = true;
  const draw = () => {
    if (!alive) return; const { g, w, H } = canvasPrep(cv); g.fillStyle = '#11100F'; g.fillRect(0, 0, w, H); const bw = w / BANDS;
    const mag = getMag?.(); if (mag) { g.globalAlpha = 0.5; for (let b = 0; b < BANDS; b++) { const hz = hzOfBand(b); const k = Math.min(mag.length - 1, Math.round(hz / 48000 * 1024)); const v = Math.max(0, Math.min(1, (20 * Math.log10((mag[k] || 0) + 1e-6) + 60) / 60)); g.fillStyle = thermalCSS(v); g.fillRect(b * bw, H - v * H, bw - 1, v * H); } g.globalAlpha = 1; }
    g.strokeStyle = '#34312C'; g.beginPath(); g.moveTo(0, H / 2); g.lineTo(w, H / 2); g.stroke();
    for (let b = 0; b < BANDS; b++) { const y = H - (cur[b] / 2) * H; g.fillStyle = cur[b] < 0.05 ? thermalCSS(0.5) : '#E9E5DC'; g.fillRect(b * bw + 1, Math.min(y, H / 2), bw - 2, Math.max(2, Math.abs(H / 2 - y))); }
    g.fillStyle = '#89847B'; g.font = `${Math.round(H * 0.09)}px "Anonymous Pro", monospace`; [100, 1000, 10000].forEach((f) => { const b = Math.log(f / 40) / Math.log(400) * (BANDS - 1); g.fillText(f >= 1000 ? f / 1000 + 'k' : String(f), b * bw, H - 4); });
  };
  const at = (e) => { const r = cv.getBoundingClientRect(); const b = Math.max(0, Math.min(BANDS - 1, Math.floor((e.clientX - r.left) / r.width * BANDS))); const v = Math.max(0, Math.min(2, 2 * (1 - (e.clientY - r.top) / r.height))); return [b, erase ? 0 : (Math.abs(v - 1) < 0.08 ? 1 : v)]; };
  const paint = (e) => { const [b, v] = at(e); cur[b] = v; if (e.shiftKey) { /* trait large */ } onChange(Float32Array.from(cur)); draw(); };
  cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); drawing = true; erase = e.altKey || e.button === 2; paint(e); });
  cv.addEventListener('pointermove', (e) => { if (drawing) { paint(e); } });
  cv.addEventListener('pointerup', () => { drawing = false; });
  cv.addEventListener('contextmenu', (e) => e.preventDefault());
  const set = (arr) => { cur = Float32Array.from(arr); onChange(Float32Array.from(cur)); draw(); };
  const tool = (label, fn) => h('button', { class: 'btn btn--sm', type: 'button', onclick: () => set(Array.from({ length: BANDS }, (_, b) => fn(hzOfBand(b), b))) }, label);
  const tools = h('div', { class: 'btn-row' }, tool('RÉINITIALISER', () => 1), tool('PASSE-BAS 2 kHz', (f) => (f < 2000 ? 1 : 0)), tool('PASSE-HAUT 500 Hz', (f) => (f > 500 ? 1 : 0)), tool('CREUX 1 kHz', (f) => (f > 700 && f < 1500 ? 0 : 1)), tool('PEIGNE', (f, b) => (b % 4 < 2 ? 1.6 : 0.1)), tool('BOOST GRAVES', (f) => (f < 200 ? 2 : 0.8)));
  const root = h('div', { class: 'stack', style: { gap: '10px' } }, cv, h('p', { class: 'note' }, 'Dessine avec le doigt ou la souris : haut = renforcer, milieu = neutre, bas = effacer. Le tracé agit réellement sur le signal ; le spectre derrière est celui du traitement en cours.'), tools);
  root.redraw = draw; root.dispose = () => { alive = false; }; requestAnimationFrame(draw); return root;
}
