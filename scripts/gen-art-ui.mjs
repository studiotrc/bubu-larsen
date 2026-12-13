// Génère les tracés « dessinés à la main » de l'interface BUBU LARSEN : cadres de boutons, de panneaux et de champs (border-image),
// hachures de remplissage, poignées de curseurs, règles griffonnées, bandeaux thermiques et illustrations d'ambiance des trois modules.
// Chaque tracé est dessiné trait par trait (dérive lente + tremblement + passes superposées + débordements aux angles) à partir d'une graine :
// ce ne sont ni des filtres ni des textures appliquées, mais de vrais contours imparfaits. Sortie : app/assets/ui/*.svg + app/css/drawn.css.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'app/assets/ui');
mkdirSync(OUT, { recursive: true });

// ---------- palette ----------
const C = { ink: '#11100F', anth: '#24221F', chalk: '#E9E5DC', ash: '#89847B', fire: '#F396C0', red: '#D9709F', amber: '#F396C0', mineral: '#F396C0' };
const THERM = [[0, [17, 16, 15]], [0.12, [30, 8, 58]], [0.3, [92, 20, 112]], [0.5, [182, 36, 96]], [0.68, [240, 74, 38]], [0.82, [252, 162, 42]], [0.93, [255, 228, 92]], [1, [255, 250, 226]]];
const therm = (t) => { t = Math.max(0, Math.min(1, t)); for (let i = 1; i < THERM.length; i++) if (t <= THERM[i][0]) { const [t0, a] = THERM[i - 1], [t1, b] = THERM[i], u = (t - t0) / (t1 - t0); return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * u)).join(',')})`; } return 'rgb(255,250,226)'; };

// ---------- aléa et tracé ----------
const prng = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const f1 = (v) => Math.round(v * 10) / 10;
/** Courbe lissée passant par les points (milieux de segments : rendu de trait posé à la main). */
const smooth = (pts) => {
  if (pts.length < 3) return `M${f1(pts[0][0])} ${f1(pts[0][1])}${pts.slice(1).map((p) => `L${f1(p[0])} ${f1(p[1])}`).join('')}`;
  let d = `M${f1(pts[0][0])} ${f1(pts[0][1])}`;
  for (let i = 1; i < pts.length - 1; i++) { const m = [(pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2]; d += `Q${f1(pts[i][0])} ${f1(pts[i][1])} ${f1(m[0])} ${f1(m[1])}`; }
  const l = pts[pts.length - 1]; return d + `L${f1(l[0])} ${f1(l[1])}`;
};
const stroke = (d, { c = C.ash, w = 1.6, o = 1, dash = '', cap = 'round' } = {}) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-opacity="${o}" stroke-linecap="${cap}" stroke-linejoin="round"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
const svgDoc = (w, h, body, extra = '') => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"${extra}>${body}</svg>\n`;
const write = (name, s) => writeFileSync(join(OUT, name), s);

/** Ligne droite tremblée : points tous les `step`, dérive lente d'amplitude `drift`, bruit `noise`. */
function wobble(r, [x0, y0], [x1, y1], { step = 6, drift = 1, noise = 0.35 } = {}) {
  const len = Math.hypot(x1 - x0, y1 - y0), n = Math.max(2, Math.round(len / step));
  const nx = -(y1 - y0) / len, ny = (x1 - x0) / len, p1 = r() * 6.28, p2 = r() * 6.28, f = 0.6 + r() * 1.4;
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, o = Math.sin(t * Math.PI * f + p1) * drift * 0.6 + Math.sin(t * Math.PI * 2.3 * f + p2) * drift * 0.4 + (r() - 0.5) * 2 * noise;
    pts.push([x0 + (x1 - x0) * t + nx * o, y0 + (y1 - y0) * t + ny * o]);
  }
  return pts;
}

// ---------- cadres 9-slice (border-image) ----------
const PRESET = {
  ash: { c: C.ash, w: [1.7, 1.0], o: [0.95, 0.5] },
  chalk: { c: C.chalk, w: [1.9, 1.1], o: [0.95, 0.55] },
  fire: { c: C.fire, w: [2.5, 1.5, 1.0], o: [1, 0.8, 0.5] },
  amber: { c: C.amber, w: [2.0, 1.2], o: [0.95, 0.55] },
  mineral: { c: C.mineral, w: [2.0, 1.2], o: [0.95, 0.55] },
  red: { c: C.red, w: [2.5, 1.5], o: [1, 0.7] },
  ink: { c: C.ink, w: [2.8, 1.9, 1.2], o: [1, 0.85, 0.6] },
  dim: { c: C.ash, w: [1.2], o: [0.45], dash: '5 5' },
};
/** Un rectangle dessiné en 4 traits indépendants (débordements ou manques aux angles), plusieurs passes, hachures d'angle optionnelles. */
function frame(seed, W, H, s, colorName, { drift = 1.1, hatch = false } = {}) {
  const P = PRESET[colorName], r = prng(seed);
  const c = s / 2;
  let body = '';
  P.w.forEach((w, pass) => {
    const off = pass === 0 ? 0 : (r() - 0.5) * 2.2;
    const ov = () => (pass === 0 ? -1.6 + r() * 4.4 : -2.2 + r() * 5.6); // < 0 : trait qui dépasse l'angle, > 0 : manque
    const L = ov(), R = ov(), T = ov(), B = ov(), L2 = ov(), R2 = ov(), T2 = ov(), B2 = ov();
    const edges = [
      wobble(r, [c + L, c + off], [W - c - R, c + off + (r() - 0.5) * 1.4], { drift }),          // haut
      wobble(r, [W - c + off, c + T], [W - c + off + (r() - 0.5) * 1.4, H - c - B], { drift }),   // droite
      wobble(r, [W - c - R2, H - c + off], [c + L2, H - c + off + (r() - 0.5) * 1.4], { drift }), // bas
      wobble(r, [c + off, H - c - B2], [c + off + (r() - 0.5) * 1.4, c + T2], { drift }),        // gauche
    ];
    for (const e of edges) body += stroke(smooth(e), { c: P.c, w, o: P.o[pass], dash: P.dash || (pass === 2 ? `${9 + Math.floor(r() * 8)} ${2 + Math.floor(r() * 3)}` : '') });
  });
  if (hatch) { // 3 petits traits de hachure dans l'angle bas-droit
    const x = W - s + 1, y = H - s + 1;
    for (let i = 0; i < 3; i++) body += stroke(`M${f1(x + i * 2.2)} ${f1(y + s - 3.5)}L${f1(x + 3.6 + i * 2.2)} ${f1(y + 1)}`, { c: P.c, w: 0.9, o: 0.55 });
  }
  return svgDoc(W, H, body);
}

const VARS = ['a', 'b', 'c', 'd'];
const BTN_COLORS = ['ash', 'chalk', 'fire', 'ink', 'dim', 'amber', 'red', 'mineral'];
VARS.forEach((v, vi) => BTN_COLORS.forEach((col, ci) => write(`frame-${v}-${col}.svg`, frame(1000 + vi * 97 + ci * 13, 96, 48, 8, col, { hatch: vi % 2 === 0 && (col === 'ash' || col === 'chalk') }))));
['a', 'b'].forEach((v, vi) => ['ash', 'chalk', 'fire', 'amber', 'mineral', 'dim'].forEach((col, ci) => write(`panel-${v}-${col}.svg`, frame(2000 + vi * 131 + ci * 17, 120, 90, 12, col, { drift: 1.6 }))));
['ash', 'chalk', 'fire', 'dim'].forEach((col, ci) => write(`field-${col}.svg`, frame(3000 + ci * 7, 64, 40, 6, col, { drift: 0.8 })));

// ---------- hachures de remplissage (tuiles 48×48) ----------
function hatchTile(seed, color, o, gap = 7, width = 1.3) {
  const r = prng(seed); let b = '';
  for (let k = -48; k <= 96; k += gap) {
    const x0 = k, y0 = 48, x1 = k + 48, y1 = 0, mx = (x0 + x1) / 2 + (r() - 0.5) * 3, my = (y0 + y1) / 2 + (r() - 0.5) * 3;
    b += stroke(`M${x0} ${y0}Q${f1(mx)} ${f1(my)} ${x1} ${y1}`, { c: color, w: width * (0.7 + r() * 0.7), o: o * (0.55 + r() * 0.45) });
  }
  return svgDoc(48, 48, b);
}
write('hatch-ink.svg', hatchTile(41, C.ink, 0.28, 6, 1.4));
write('hatch-ember.svg', hatchTile(42, C.fire, 0.34, 6, 1.5));
write('hatch-chalk.svg', hatchTile(43, C.chalk, 0.1, 7, 1.2));
write('hatch-ash.svg', hatchTile(44, C.ash, 0.22, 8, 1.2));
write('hatch-amber.svg', hatchTile(45, C.amber, 0.2, 7, 1.3));

// ---------- annotations : soulignement de survol, poignée de curseur, piste, règles ----------
(() => {
  const r = prng(77); let b = '';
  b += stroke(smooth(wobble(r, [3, 6], [97, 5], { step: 9, drift: 1.2, noise: 0.3 })), { c: C.fire, w: 2.4 });
  b += stroke(smooth(wobble(r, [14, 9.5], [88, 9], { step: 9, drift: 1, noise: 0.3 })), { c: C.fire, w: 1.3, o: 0.7 });
  write('mark-underline.svg', svgDoc(100, 12, b, ' preserveAspectRatio="none"'));
})();
(() => {
  const r = prng(78); let b = '';
  b += stroke(smooth(wobble(r, [4, 4], [4, 96], { step: 9, drift: 1.2, noise: 0.3 })), { c: C.fire, w: 2.4 });
  write('mark-side.svg', svgDoc(8, 100, b, ' preserveAspectRatio="none"'));
})();
function knob(color, seed) {
  const r = prng(seed), W = 22, H = 40;
  const poly = [[4, 3], [11, 1.5], [18, 3.5], [19.5, 14], [18.5, 27], [19, 37], [11, 38.5], [3.5, 37], [2.5, 22], [3.2, 12]].map(([x, y]) => [x + (r() - 0.5) * 1.6, y + (r() - 0.5) * 1.6]);
  let b = `<path d="${smooth([...poly, poly[0]]).replace(/L[^LQ]*$/, '')}Z" fill="${color}" stroke="${C.ink}" stroke-width="2" stroke-linejoin="round"/>`;
  for (let k = 0; k < 6; k++) b += stroke(`M${f1(4 + r() * 2)} ${14 + k * 4.6}L${f1(18 - r() * 2)} ${f1(10 + k * 4.6 + r() * 2)}`, { c: C.ink, w: 1, o: 0.35 });
  b += stroke(`M11 6L11 34`, { c: C.ink, w: 1.6, o: 0.8 });
  return svgDoc(W, H, b);
}
write('knob-fire.svg', knob(C.fire, 91)); write('knob-chalk.svg', knob(C.chalk, 92)); write('knob-amber.svg', knob(C.amber, 93));
(() => {
  const r = prng(95); let b = '';
  b += stroke(smooth(wobble(r, [0, 6], [64, 6], { step: 8, drift: 0.9, noise: 0.35 })), { c: C.ash, w: 1.8, o: 0.95 });
  b += stroke(smooth(wobble(r, [0, 7.3], [64, 7.3], { step: 8, drift: 0.7, noise: 0.3 })), { c: C.ash, w: 0.9, o: 0.45, dash: '9 3 14 4' });
  for (let x = 4; x < 64; x += 16) b += stroke(`M${x + r() * 1.2} ${2 + r()}L${x + r()} ${10 - r()}`, { c: C.ash, w: x % 32 === 4 ? 1.4 : 0.9, o: 0.7 });
  write('track.svg', svgDoc(64, 12, b));
})();
function rule(seed, color, w = 240, h = 10) {
  const r = prng(seed); let b = '';
  b += stroke(smooth(wobble(r, [0, h / 2], [w, h / 2], { step: 10, drift: 1.4, noise: 0.45 })), { c: color, w: 1.9 });
  b += stroke(smooth(wobble(r, [0, h / 2 + 1.5], [w, h / 2 + 1], { step: 10, drift: 1.1, noise: 0.4 })), { c: color, w: 0.9, o: 0.5, dash: '18 5 30 7' });
  return svgDoc(w, h, b);
}
write('rule-faint.svg', (() => { const r = prng(16); return svgDoc(240, 10, stroke(smooth(wobble(r, [0, 5], [240, 5], { step: 10, drift: 1.3, noise: 0.4 })), { c: C.ash, w: 1.2, o: 0.5 })); })());
write('rule-ash.svg', rule(11, C.ash)); write('rule-chalk.svg', rule(12, C.chalk)); write('rule-fire.svg', rule(13, C.chalk)); write('rule-amber.svg', rule(14, C.ash)); write('rule-mineral.svg', rule(15, C.ash));

// ---------- bandeau thermique (profil spectral en pics, rampe froide → chaude) ----------
(() => {
  const r = prng(55), W = 1200, H = 22; let b = '';
  const n = 240, pts = [];
  for (let i = 0; i <= n; i++) { const x = i / n; const env = Math.exp(-((x - 0.28) ** 2) / 0.02) * 0.6 + Math.exp(-((x - 0.66) ** 2) / 0.008) + Math.exp(-((x - 0.9) ** 2) / 0.004) * 0.7 + 0.12; pts.push([x * W, H - 1 - Math.min(1, env * (0.45 + r() * 0.65)) * (H - 3)]); }
  b += `<defs><linearGradient id="g" x1="0" x2="1">${THERM.map(([t, c]) => `<stop offset="${t}" stop-color="rgb(${c.join(',')})"/>`).join('')}</linearGradient></defs>`;
  b += `<path d="${smooth([[0, H], ...pts, [W, H]])}Z" fill="url(#g)" fill-opacity="0.9"/>`;
  b += stroke(smooth(pts), { c: C.chalk, w: 1, o: 0.55 });
  write('thermal-strip.svg', svgDoc(W, H, b, ' preserveAspectRatio="none"'));
})();

// ---------- glyphes griffonnés (chiffres de tablature, croix muettes) ----------
const GLYPH = { 0: [[.5, 0], [.12, .35], [.1, 1.2], [.5, 1.6], [.9, 1.2], [.88, .35], [.5, 0]], 1: [[.25, .4], [.55, 0], [.55, 1.6]], 2: [[.1, .35], [.3, .05], [.7, .05], [.85, .4], [.1, 1.6], [.9, 1.6]],
  3: [[.1, .15], [.5, 0], [.85, .3], [.5, .75], [.9, 1.1], [.55, 1.6], [.1, 1.4]], 4: [[.7, 1.6], [.7, 0], [.05, 1.1], [.95, 1.1]], 5: [[.85, 0], [.15, 0], [.1, .7], [.6, .6], [.9, 1], [.6, 1.55], [.1, 1.4]],
  7: [[.1, 0], [.9, 0], [.4, 1.6]], 8: [[.5, .8], [.15, .4], [.5, 0], [.85, .4], [.5, .8], [.1, 1.2], [.5, 1.6], [.9, 1.2], [.5, .8]], 9: [[.2, 1.55], [.7, 1.2], [.9, .5], [.6, 0], [.2, .2], [.2, .7], [.6, .8], [.88, .5]] };
function glyph(r, ch, x, y, size, color, w = 1.8, o = 0.95) {
  if (ch === 'x') return stroke(`M${f1(x)} ${f1(y)}L${f1(x + size * 0.8)} ${f1(y + size * 1.4)}`, { c: color, w, o }) + stroke(`M${f1(x + size * 0.85)} ${f1(y + 0.1 * size)}L${f1(x - 0.05 * size)} ${f1(y + size * 1.5)}`, { c: color, w, o });
  const g = GLYPH[ch]; if (!g) return '';
  return stroke(smooth(g.map(([gx, gy]) => [x + gx * size * 0.8 + (r() - 0.5) * size * 0.1, y + gy * size * 0.88 + (r() - 0.5) * size * 0.1])), { c: color, w, o });
}

// ---------- illustrations d'ambiance des modules ----------
/** LAB : traces de résonance empilées (rangées de spectres), pics chauffés par l'amplitude, réticule de mesure. */
function heroLab(W = 1500, H = 440) {
  const r = prng(501); let b = '';
  const rows = 24, top = 40, bot = H - 24;
  const peaks = Array.from({ length: 9 }, () => ({ x: 0.06 + r() * 0.88, a: 0.35 + r() * 0.65, s: 0.012 + r() * 0.05 }));
  for (let row = 0; row < rows; row++) {
    const y0 = top + (bot - top) * (row / (rows - 1)), pts = [], amps = [];
    const drift = Math.sin(row * 0.45) * 0.04;
    for (let i = 0; i <= 120; i++) {
      const x = i / 120; let a = 0.05;
      for (const p of peaks) a += p.a * Math.exp(-((x - (p.x + drift)) ** 2) / (2 * p.s * p.s));
      a *= 0.55 + 0.9 * Math.abs(Math.sin(row * 0.31 + i * 0.07)) * r() + 0.2; amps.push(Math.min(1.4, a));
      pts.push([30 + x * (W - 60), y0 - Math.min(1.4, a) * 52 * (0.4 + 0.6 * (row / rows))]);
    }
    b += `<path d="${smooth([[30, y0 + 40], ...pts, [W - 30, y0 + 40]])}Z" fill="${C.ink}"/>`;
    b += stroke(smooth(pts), { c: C.ash, w: 1.2, o: 0.7 });
    // couches thermiques : froid (pourpre) → rouge → orange → ambre → crête presque blanche, selon l'amplitude locale
    for (const [thr, t, w] of [[0.28, 0.3, 1.5], [0.48, 0.55, 1.8], [0.72, 0.78, 2.0], [0.98, 0.92, 2.2], [1.2, 1, 2.4]]) {
      let run = [];
      for (let i = 0; i < pts.length; i++) { if (amps[i] > thr) run.push(pts[i]); else { if (run.length > 1) b += stroke(smooth(run), { c: therm(t), w }); run = []; } }
      if (run.length > 1) b += stroke(smooth(run), { c: therm(t), w });
    }
  }
  // réticule et repères de mesure dessinés
  const cx = W * 0.62, cy = H * 0.5;
  b += stroke(smooth(wobble(r, [cx, 14], [cx, H - 10], { drift: 1.4 })), { c: C.chalk, w: 1.1, o: 0.6, dash: '8 6' });
  b += stroke(smooth(wobble(r, [20, cy], [W - 20, cy], { drift: 1.4 })), { c: C.chalk, w: 1.1, o: 0.35, dash: '8 6' });
  for (let k = 0; k < 8; k++) { const x = 60 + k * ((W - 120) / 7); b += stroke(`M${f1(x)} ${H - 18}L${f1(x + r())} ${H - (k % 2 ? 11 : 6)}`, { c: C.ash, w: 1.4 }); }
  b += `<circle cx="${cx}" cy="${cy - 40}" r="22" fill="none" stroke="${C.fire}" stroke-width="2.2" stroke-dasharray="46 7 20 6" stroke-linecap="round"/>`;
  return svgDoc(W, H, b);
}
/** VAULT : page de carnet — lignes de cahier, marge rouge, portées de tablature griffonnées, taches de fusain, surligneur ambre. */
function heroVault(W = 1500, H = 440) {
  const r = prng(502); let b = '';
  for (let k = 0; k < 9; k++) b += stroke(smooth(wobble(r, [r() * W, r() * H], [r() * W, r() * H], { step: 30, drift: 14, noise: 4 })), { c: C.chalk, w: 16 + r() * 22, o: 0.035 + r() * 0.03 });
  for (let y = 34; y < H; y += 30) b += stroke(smooth(wobble(r, [10, y], [W - 10, y + (r() - 0.5) * 3], { step: 40, drift: 1.2 })), { c: C.ash, w: 1, o: 0.32 });
  b += stroke(smooth(wobble(r, [118, 6], [120, H - 6], { step: 30, drift: 1.6 })), { c: C.red, w: 1.8, o: 0.8 });
  b += stroke(smooth(wobble(r, [124, 6], [125, H - 6], { step: 30, drift: 1.6 })), { c: C.red, w: 1, o: 0.4 });
  const staves = [[180, 70], [440, 110]];
  for (const [ox, oy] of staves) {
    const len = 880; b += `<rect x="${ox + 40}" y="${oy - 10}" width="360" height="22" fill="${C.amber}" fill-opacity="0.18" transform="rotate(-1 ${ox} ${oy})"/>`;
    for (let s = 0; s < 6; s++) b += stroke(smooth(wobble(r, [ox, oy + s * 17], [ox + len, oy + s * 17 + (r() - 0.5) * 2], { step: 40, drift: 1.2 })), { c: C.chalk, w: 1.3, o: 0.7 });
    for (const x of [ox, ox + len]) b += stroke(smooth(wobble(r, [x, oy - 2], [x, oy + 87], { step: 20, drift: 1 })), { c: C.chalk, w: 2.2, o: 0.85 });
    let x = ox + 36;
    while (x < ox + len - 40) { const s = Math.floor(r() * 6), f = [0, 0, 3, 5, 5, 7, 8, 10][Math.floor(r() * 8)]; const ch = String(f); const sz = 15; let gx = x; for (const d of ch) { b += glyph(r, d, gx, oy + s * 17 - 11, sz, f === 0 ? C.chalk : C.amber, 1.7); gx += sz * 0.85; } x += 44 + r() * 70; }
    for (let q = 0; q < 14; q++) b += stroke(`M${f1(ox + 36 + q * 60)} ${oy + 108}L${f1(ox + 36 + q * 60)} ${oy + 126}`, { c: C.chalk, w: 1.5, o: 0.7 });
    for (let q = 0; q < 6; q++) b += stroke(smooth(wobble(r, [ox + 36 + q * 130, oy + 126], [ox + 36 + q * 130 + 52, oy + 126], { step: 12, drift: 0.8 })), { c: C.chalk, w: 3.2, o: 0.8 });
  }
  b += stroke(smooth(wobble(r, [160, 232], [560, 238], { step: 20, drift: 2 })), { c: C.fire, w: 2.4 });
  for (let k = 0; k < 4; k++) b += glyph(r, 'x', 190 + k * 60, 275, 14, C.chalk, 1.8, 0.9);
  const sc = r() * 40; for (let k = 0; k < 7; k++) b += stroke(smooth(wobble(r, [1120 + k * 4, 280 + k * 3 + sc], [1280 + k * 4, 270 + k * 3 + sc], { step: 16, drift: 3 })), { c: C.ash, w: 1.5, o: 0.6 });
  return svgDoc(W, H, b);
}
/** ARCHIVE : carnet technique — pédales dessinées, câbles de patch, cotes et repères d'inventaire. */
function heroArchive(W = 1500, H = 440) {
  const r = prng(503); let b = '';
  for (let x = 40; x < W; x += 40) for (let y = 40; y < H; y += 40) b += `<circle cx="${x}" cy="${y}" r="1.1" fill="${C.ash}" fill-opacity="0.35"/>`;
  const pedals = [[90, 120, 170, 250], [330, 90, 150, 220], [560, 130, 190, 260], [830, 100, 160, 230], [1080, 120, 180, 250]];
  pedals.forEach(([x, y, w, h], i) => {
    const col = i % 2 ? C.chalk : C.mineral;
    const e = [wobble(r, [x, y], [x + w, y + r() * 3], { drift: 1.4 }), wobble(r, [x + w, y], [x + w, y + h], { drift: 1.4 }), wobble(r, [x + w, y + h], [x, y + h], { drift: 1.4 }), wobble(r, [x, y + h], [x, y], { drift: 1.4 })];
    for (const ed of e) { b += stroke(smooth(ed), { c: col, w: 2.2, o: 0.95 }); }
    for (const ed of e) b += stroke(smooth(ed.map(([px, py]) => [px + (r() - 0.5) * 3, py + (r() - 0.5) * 3])), { c: col, w: 1, o: 0.5 });
    for (let k = 0; k < 3; k++) { const kx = x + w * (0.22 + k * 0.28), ky = y + 36; b += `<circle cx="${f1(kx)}" cy="${ky}" r="13" fill="none" stroke="${col}" stroke-width="1.8" stroke-dasharray="${60 + k * 4} 4"/>`; const a = -2.2 + r() * 2.6; b += stroke(`M${f1(kx)} ${ky}L${f1(kx + Math.cos(a) * 11)} ${f1(ky + Math.sin(a) * 11)}`, { c: col, w: 2 }); }
    b += `<circle cx="${x + w / 2}" cy="${y + h - 52}" r="22" fill="none" stroke="${col}" stroke-width="2.2" stroke-dasharray="120 8"/>`;
    b += `<circle cx="${x + w - 20}" cy="${y + 12}" r="4.5" fill="${i % 2 ? C.fire : C.amber}"/>`;
    b += glyph(r, String((i + 1) % 10), x + 10, y + h + 18, 16, C.chalk, 1.6, 0.8);
    if (i < pedals.length - 1) { const [nx, ny, , nh] = pedals[i + 1]; const x0 = x + w, y0 = y + h - 30, x1 = nx, y1 = ny + nh - 30; b += stroke(`M${x0} ${y0}C${x0 + 60} ${y0 + 70 + r() * 30} ${x1 - 60} ${y1 + 80 - r() * 30} ${x1} ${y1}`, { c: C.fire, w: 2.6, o: 0.9 }); b += `<circle cx="${x0}" cy="${y0}" r="5" fill="${C.ink}" stroke="${C.fire}" stroke-width="2"/><circle cx="${x1}" cy="${y1}" r="5" fill="${C.ink}" stroke="${C.fire}" stroke-width="2"/>`; }
  });
  b += stroke(`M90 ${H - 40}L1260 ${H - 40}`, { c: C.ash, w: 1.2, o: 0.7 }) + stroke(`M90 ${H - 48}L90 ${H - 32}M1260 ${H - 48}L1260 ${H - 32}`, { c: C.ash, w: 1.2, o: 0.7 });
  return svgDoc(W, H, b);
}
write('hero-lab.svg', heroLab()); write('hero-vault.svg', heroVault()); write('hero-archive.svg', heroArchive());


// ---------- fonds d'ambiance : lignes de cahier, marge, grille de mesure, pointillés d'inventaire ----------
(() => {
  const r = prng(61);
  write('paper-lines.svg', svgDoc(360, 36, stroke(smooth(wobble(r, [0, 35], [360, 35], { step: 30, drift: 1.1, noise: 0.35 })), { c: C.ash, w: 1.1, o: 0.2 })));
  write('margin-line.svg', svgDoc(8, 400, stroke(smooth(wobble(r, [4, 0], [4, 400], { step: 30, drift: 1.4, noise: 0.4 })), { c: C.ash, w: 1.5, o: 0.45 }) + stroke(smooth(wobble(r, [7, 0], [7, 400], { step: 30, drift: 1.2, noise: 0.4 })), { c: C.ash, w: 0.8, o: 0.25 })));
  let g = '';
  for (let k = 0; k < 2; k++) for (let j = 0; j < 2; j++) { const x = 20 + k * 80, y = 20 + j * 80; g += stroke(`M${x - 5} ${y}L${x + 5} ${y + r() - 0.5}M${x} ${y - 5}L${x + r() - 0.5} ${y + 5}`, { c: C.ash, w: 1, o: 0.4 }); }
  for (let x = 20; x <= 180; x += 20) for (let y = 20; y <= 180; y += 20) if (!(x % 80 === 20 && y % 80 === 20 && x < 120 && y < 120)) g += `<circle cx="${x}" cy="${y}" r="0.8" fill="${C.ash}" fill-opacity="0.22"/>`;
  write('grid-lab.svg', svgDoc(160, 160, g));
  let d = '';
  for (let x = 14; x < 56; x += 28) for (let y = 14; y < 56; y += 28) d += `<circle cx="${x + (r() - 0.5) * 1.2}" cy="${y + (r() - 0.5) * 1.2}" r="1.3" fill="${C.mineral}" fill-opacity="0.2"/>`;
  write('dots-archive.svg', svgDoc(56, 56, d));
})();

// ---------- CSS généré : cadres par variante et par état ----------
const rules = [];
const bi = (sel, v, col, extra = '') => rules.push(`${sel} { border-image-source: url('../assets/ui/frame-${v}-${col}.svg'); ${extra} }`.replace(' }', ' }'));
const V = { a: '4n+1', b: '4n+2', c: '4n+3', d: '4n' };
let css = `/* GÉNÉRÉ par scripts/gen-art-ui.mjs — ne pas éditer à la main. Cadres dessinés (border-image) : quatre variantes de tracé par état. */\n`;
for (const [v, nth] of Object.entries(V)) {
  const b = `.btn:not(.btn--ghost):nth-child(${nth})`;
  css += `${b} { border-image-source: url('../assets/ui/frame-${v}-ash.svg'); }\n`;
  css += `${b}:hover { border-image-source: url('../assets/ui/frame-${v}-chalk.svg'); }\n`;
  css += `${b}:is(.is-on, [aria-pressed='true']) { border-image-source: url('../assets/ui/frame-${v}-chalk.svg'); }\n`;
  css += `${b}.btn--solid { border-image-source: url('../assets/ui/frame-${v}-ink.svg'); }\n`;
  css += `${b}.btn--rec:not(.btn--solid) { border-image-source: url('../assets/ui/frame-${v}-red.svg'); }\n`;
  css += `${b}.btn--amber { border-image-source: url('../assets/ui/frame-${v}-amber.svg'); }\n`;
  css += `${b}:active:not([disabled]):not([aria-disabled='true']) { border-image-source: url('../assets/ui/frame-${v}-chalk.svg'); }\n`;
  css += `${b}:is([disabled], [aria-disabled='true']) { border-image-source: url('../assets/ui/frame-${v}-dim.svg'); }\n`;
}
for (const [v, nth] of Object.entries({ a: '2n+1', b: '2n' })) {
  const p = `.panel:nth-child(${nth})`;
  css += `${p} { border-image-source: url('../assets/ui/panel-${v}-ash.svg'); }\n`;
  css += `body[data-mod='vault'] ${p} { border-image-source: url('../assets/ui/panel-${v}-ash.svg'); }\n`;
  css += `body[data-mod='lab'] ${p} { border-image-source: url('../assets/ui/panel-${v}-chalk.svg'); }\n`;
  css += `body[data-mod='archive'] ${p} { border-image-source: url('../assets/ui/panel-${v}-ash.svg'); }\n`;
  css += `${p}.panel--ink { border-image-source: url('../assets/ui/panel-${v}-dim.svg'); }\n`;
}
writeFileSync(join(ROOT, 'app/css/drawn.css'), css);
console.log('gen-art-ui : %d fichiers dans app/assets/ui, app/css/drawn.css', 0 + (await import('node:fs')).readdirSync(OUT).length);
