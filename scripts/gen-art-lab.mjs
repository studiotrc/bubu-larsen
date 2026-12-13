// Filigranes gravés des en-têtes de modules (SVG statiques, déterministes, tracé fin) :
//   gothic-vault.svg     — façade gothique, rosace, lancettes, pinacles, vol de chauves-souris (RIFF VAULT)
//   schematic-lab.svg    — schémas techniques : courbes de réponse, formes d'onde, matrice de modulation (RIFF LAB)
//   patch-archive.svg    — plan de câblage : jacks, câbles de patch, châssis de pédales, potentiomètres (TONE ARCHIVE)
//   tracery-rose.svg     — rosace seule, pour les zones vides
// Aucun texte (les SVG chargés en <img> n'ont pas accès aux polices). Utilisés à 4–8 % d'opacité via CSS.
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'app', 'assets', 'art');
mkdirSync(OUT, { recursive: true });
const IV = '#E9E6DF';
const f = (n) => Math.round(n * 10) / 10;
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const wrap = (W, H, body, extra = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice" fill="none" stroke="${IV}" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">${extra}${body}</svg>`;

// ---------- gothique ----------
/** Arc brisé équilatéral : largeur w, pieds en baseY, naissance à springY. */
function arch(cx, baseY, w, springY) {
  const x0 = cx - w / 2, x1 = cx + w / 2, apex = springY - w * 0.866;
  return `M${f(x0)},${f(baseY)}L${f(x0)},${f(springY)}A${f(w)},${f(w)} 0 0 1 ${f(cx)},${f(apex)}A${f(w)},${f(w)} 0 0 1 ${f(x1)},${f(springY)}L${f(x1)},${f(baseY)}`;
}
const archTop = (w, springY) => springY - w * 0.866;

/** Lancette à remplage : arc, arc intérieur, meneau, oculus. */
function lancet(cx, baseY, w, springY, tracery = true) {
  let d = arch(cx, baseY, w, springY) + arch(cx, baseY, w * 0.72, springY);
  d += `M${f(cx)},${f(baseY)}V${f(archTop(w * 0.72, springY) + w * 0.2)}`;
  if (tracery) {
    const ry = archTop(w * 0.72, springY) + w * 0.12 + w * 0.1;
    d += `M${f(cx + w * 0.09)},${f(ry)}A${f(w * 0.09)},${f(w * 0.09)} 0 1 1 ${f(cx - w * 0.09)},${f(ry)}A${f(w * 0.09)},${f(w * 0.09)} 0 1 1 ${f(cx + w * 0.09)},${f(ry)}`;
  }
  return d;
}

function rose(cx, cy, R, n = 12) {
  let d = '';
  const circle = (x, y, r) => `M${f(x + r)},${f(y)}A${f(r)},${f(r)} 0 1 1 ${f(x - r)},${f(y)}A${f(r)},${f(r)} 0 1 1 ${f(x + r)},${f(y)}`;
  d += circle(cx, cy, R) + circle(cx, cy, R * 0.93) + circle(cx, cy, R * 0.22) + circle(cx, cy, R * 0.15);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, a2 = ((i + 0.5) / n) * Math.PI * 2;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    d += `M${f(cx + c * R * 0.22)},${f(cy + s * R * 0.22)}L${f(cx + c * R * 0.62)},${f(cy + s * R * 0.62)}`; // rayon
    d += circle(cx + c * R * 0.74, cy + s * R * 0.74, R * 0.115); // lobe
    // arc brisé entre deux rayons
    const p1 = [cx + c * R * 0.62, cy + s * R * 0.62];
    const a3 = ((i + 1) / n) * Math.PI * 2;
    const p2 = [cx + Math.cos(a3) * R * 0.62, cy + Math.sin(a3) * R * 0.62];
    d += `M${f(p1[0])},${f(p1[1])}Q${f(cx + Math.cos(a2) * R * 0.92)},${f(cy + Math.sin(a2) * R * 0.92)} ${f(p2[0])},${f(p2[1])}`;
    d += `M${f(cx + Math.cos(a2) * R * 0.93)},${f(cy + Math.sin(a2) * R * 0.93)}L${f(cx + Math.cos(a2) * R * 1.0)},${f(cy + Math.sin(a2) * R * 1.0)}`;
  }
  return d;
}

/** Pinacle : fût, flèche, crochets (petits traits) et fleuron. */
function pinnacle(x, baseY, w, h, r) {
  let d = `M${f(x - w / 2)},${f(baseY)}V${f(baseY - h * 0.55)}L${f(x)},${f(baseY - h)}L${f(x + w / 2)},${f(baseY - h * 0.55)}V${f(baseY)}`;
  d += `M${f(x)},${f(baseY - h)}V${f(baseY - h - h * 0.16)}M${f(x - w * 0.18)},${f(baseY - h - h * 0.08)}H${f(x + w * 0.18)}`;
  const k = Math.max(3, Math.round(h / 16));
  for (let i = 1; i <= k; i++) {
    const t = i / (k + 1), y = baseY - h * 0.55 - h * 0.45 * t, hw = (w / 2) * (1 - t);
    d += `M${f(x - hw)},${f(y)}l${f(-w * 0.14)},${f(-2 - r() * 2)}M${f(x + hw)},${f(y)}l${f(w * 0.14)},${f(-2 - r() * 2)}`;
  }
  d += `M${f(x - w / 2)},${f(baseY - h * 0.3)}H${f(x + w / 2)}M${f(x - w / 2)},${f(baseY - h * 0.15)}H${f(x + w / 2)}`;
  return d;
}

function hatch(x, y, w, h, gap, slope = 0.6) {
  let d = '';
  for (let i = 0; i <= w / gap; i++) d += `M${f(x + i * gap)},${f(y + h)}l${f(h * slope)},${f(-h)}`;
  return d;
}

function bat(x, y, s, rot, r) {
  const w = 10 * s;
  const pts = [[0, 0], [w * 0.25, -w * 0.28], [w * 0.5, -w * 0.12], [w * 0.62, -w * 0.4], [w * 1.0, -w * 0.18], [w * 0.8, w * 0.02], [w * 0.55, w * 0.06], [w * 0.3, w * 0.14], [0, w * 0.1]];
  const mirror = pts.map(([a, b]) => [-a, b]).reverse();
  const all = [...pts, ...mirror];
  const c = Math.cos(rot), sn = Math.sin(rot);
  return 'M' + all.map(([a, b]) => `${f(x + a * c - b * sn)},${f(y + a * sn + b * c)}`).join('L') + 'Z';
}

function gothic() {
  const W = 1200, H = 720, r = rng(9);
  const base = H - 20;
  let d = '', filled = '';
  // sol / pavés
  d += `M0,${base}H${W}`;
  for (let i = 0; i < 40; i++) d += `M${f(i * 32 - 20)},${base}l${f(-14)},${f(14)}`;
  // nef centrale
  const cx = 600, nefW = 330, nefTop = 250;
  d += `M${cx - nefW / 2},${base}V${nefTop}H${cx + nefW / 2}V${base}`;
  // pignon + grande lancette haute
  d += `M${cx - nefW / 2 - 14},${nefTop}L${cx},${nefTop - 150}L${cx + nefW / 2 + 14},${nefTop}`;
  d += `M${cx - nefW / 2 + 14},${nefTop}L${cx},${nefTop - 124}L${cx + nefW / 2 - 14},${nefTop}`;
  for (let i = 0; i < 9; i++) { const t = (i + 1) / 10; d += `M${f(cx - (nefW / 2 + 14) * (1 - t))},${f(nefTop - 150 * t)}l${f(-8)},${f(-3 - r() * 3)}M${f(cx + (nefW / 2 + 14) * (1 - t))},${f(nefTop - 150 * t)}l${f(8)},${f(-3 - r() * 3)}`; }
  d += pinnacle(cx, nefTop - 150, 20, 70, r);
  // rosace
  d += rose(cx, nefTop + 80, 78, 12);
  // galerie à arcatures sous la rosace
  const gy = nefTop + 190;
  d += `M${cx - nefW / 2},${gy}H${cx + nefW / 2}M${cx - nefW / 2},${gy + 10}H${cx + nefW / 2}`;
  for (let i = 0; i < 11; i++) { const x = cx - nefW / 2 + 15 + i * ((nefW - 30) / 10); d += `M${f(x - 10)},${gy}V${gy - 22}A10,10 0 0 1 ${f(x + 10)},${gy - 22}V${gy}`; }
  // portail à ébrasements : 4 arcs concentriques
  const pw = 150, py = base;
  for (let k = 0; k < 4; k++) { const w = pw - k * 26; d += arch(cx, py, w, py - 110 + k * 8); }
  d += `M${cx},${py}V${f(archTop(pw - 78, py - 110 + 24) + 40)}`;
  // tympan : petite rosace et statues (colonnettes)
  d += rose(cx, py - 140, 18, 8);
  for (let k = 0; k < 4; k++) for (const sgn of [-1, 1]) { const x = cx + sgn * (pw / 2 - k * 13 - 6); d += `M${f(x - 3)},${py}V${py - 86}M${f(x + 3)},${py}V${py - 86}`; }
  // lancettes latérales de la nef
  for (const sgn of [-1, 1]) {
    d += lancet(cx + sgn * 120, nefTop + 150, 44, nefTop + 100);
    d += lancet(cx + sgn * 74, nefTop + 120, 30, nefTop + 84, false);
  }
  // contreforts et pinacles
  const buttress = (x, side) => {
    let b = '';
    const w = 44;
    b += `M${x - w / 2},${base}V${nefTop - 20}L${x},${nefTop - 60}L${x + w / 2},${nefTop - 20}V${base}`;
    for (const y of [nefTop + 40, nefTop + 140, nefTop + 260]) b += `M${x - w / 2},${y}L${x},${y - 14}L${x + w / 2},${y}`;
    b += pinnacle(x, nefTop - 60, 22, 92, r);
    b += hatch(x + (side > 0 ? 6 : -w / 2 + 2), nefTop - 10, w / 2 - 6, base - nefTop - 20, 6, 0.0);
    return b;
  };
  d += buttress(cx - nefW / 2 - 50, -1) + buttress(cx + nefW / 2 + 50, 1);
  // tours latérales à lancettes et flèches ajourées
  const tower = (x, w, top) => {
    let b = `M${x - w / 2},${base}V${top}H${x + w / 2}V${base}`;
    b += `M${x - w / 2 - 8},${top}H${x + w / 2 + 8}M${x - w / 2},${top + 14}H${x + w / 2}`;
    const sp = top - 220;
    b += `M${x - w / 2},${top}L${x},${sp}L${x + w / 2},${top}`;
    for (let i = 1; i <= 14; i++) { const t = i / 15, y = top - 220 * t, hw = (w / 2) * (1 - t); b += `M${f(x - hw)},${f(y)}l${f(-9)},${f(-4 - r() * 3)}M${f(x + hw)},${f(y)}l${f(9)},${f(-4 - r() * 3)}`; }
    b += `M${x},${sp}V${sp - 26}M${x - 6},${sp - 14}H${x + 6}`;
    for (let k = 0; k < 2; k++) b += lancet(x, top + 130 + k * 150, w * 0.42, top + 82 + k * 150, false);
    b += `M${x - w / 2 + 8},${top + 10}V${top + 40}M${x + w / 2 - 8},${top + 10}V${top + 40}`;
    return b;
  };
  d += tower(cx - 370, 150, 300) + tower(cx + 370, 150, 300);
  // bas-côtés : entre le contrefort et la tour
  for (const sgn of [-1, 1]) {
    const x0 = cx + sgn * (nefW / 2 + 72), x1 = cx + sgn * (370 - 75);
    d += `M${x0},${base - 70}H${x1}M${x0},${base - 76}H${x1}`;
    for (let i = 0; i < 2; i++) { const x = x0 + sgn * (20 + i * 36); d += lancet(x, base - 30, 20, base - 96, false); }
  }
  // chauves-souris
  for (let i = 0; i < 26; i++) {
    const x = r() * W, y = 20 + r() * 330, s = 0.7 + r() * 1.5, rot = (r() - 0.5) * 0.9;
    if (Math.abs(x - cx) < 40 && y > 130) continue;
    filled += bat(x, y, s, rot, r);
  }
  return wrap(W, H, `<path d="${d}"/><path d="${filled}" fill="${IV}" stroke="none"/>`);
}

// ---------- schémas de laboratoire ----------
function schematic() {
  const W = 1200, H = 480, r = rng(31);
  let d = '', dots = '';
  const axes = (x, y, w, h, nx = 8, ny = 4) => {
    let a = `M${x},${y}V${y + h}H${x + w}`;
    for (let i = 0; i <= nx; i++) a += `M${f(x + (w * i) / nx)},${y + h}v6`;
    for (let j = 0; j <= ny; j++) a += `M${x},${f(y + (h * j) / ny)}h-6`;
    for (let i = 1; i < nx; i++) for (let j = 0; j < ny; j++) a += `M${f(x + (w * i) / nx)},${f(y + (h * j) / ny)}h2`;
    return a;
  };
  // 1. courbes de réponse d'un filtre résonant (3 résonances)
  d += axes(40, 40, 330, 170);
  for (const [fc, q] of [[0.3, 0.7], [0.45, 2.2], [0.6, 5]]) {
    let p = '';
    for (let i = 0; i <= 160; i++) {
      const u = i / 160, x = u / fc;
      const m = 1 / Math.sqrt((1 - x * x) ** 2 + (x / q) ** 2);
      const db = 20 * Math.log10(Math.max(m, 0.001));
      const y = 40 + 170 * (0.35 - db / 52);
      p += `${i ? 'L' : 'M'}${f(40 + u * 330)},${f(Math.min(210, Math.max(40, y)))}`;
    }
    d += p;
  }
  d += `M40,${f(40 + 170 * 0.35)}H370`;
  d += `M${f(40 + 330 * 0.6)},40V210`;
  // 2. formes d'onde
  const wave = (x, y, w, h, fn) => { let p = ''; for (let i = 0; i <= 200; i++) p += `${i ? 'L' : 'M'}${f(x + (w * i) / 200)},${f(y + h / 2 - (h / 2) * fn(i / 200))}`; return p + `M${x},${y + h / 2}H${x + w}`; };
  d += wave(430, 40, 300, 46, (u) => Math.sin(u * Math.PI * 6));
  d += wave(430, 100, 300, 46, (u) => 2 * ((u * 5) % 1) - 1);
  d += wave(430, 160, 300, 46, (u) => (Math.sin(u * Math.PI * 8) > 0 ? 1 : -1) * 0.9);
  d += wave(430, 220, 300, 46, () => (r() - 0.5) * 1.9);
  // 3. matrice de modulation 8×8
  const mx = 800, my = 40, cell = 24;
  for (let i = 0; i <= 8; i++) d += `M${mx + i * cell},${my}V${my + 8 * cell}M${mx},${my + i * cell}H${mx + 8 * cell}`;
  for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) if (r() < 0.3) { const cxx = mx + i * cell + cell / 2, cyy = my + j * cell + cell / 2, rr = 3 + r() * 5; dots += `M${f(cxx + rr)},${f(cyy)}A${f(rr)},${f(rr)} 0 1 1 ${f(cxx - rr)},${f(cyy)}A${f(rr)},${f(rr)} 0 1 1 ${f(cxx + rr)},${f(cyy)}Z`; }
  // 4. courbes de transfert d'une distorsion (drive croissant) + diagonale
  d += axes(40, 270, 250, 170, 4, 4);
  d += `M40,440L290,270`;
  for (const k of [1.5, 4, 12]) { let p = ''; for (let i = 0; i <= 120; i++) { const x = (i / 120) * 2 - 1; const y = Math.tanh(k * x) / Math.tanh(k); p += `${i ? 'L' : 'M'}${f(40 + (i / 120) * 250)},${f(355 - y * 85)}`; } d += p; }
  // 5. spectre harmonique (lollipops)
  d += axes(350, 270, 380, 170, 12, 4);
  for (let h = 1; h <= 24; h++) { const amp = (1 / h) * (h % 2 ? 1 : 0.45) * (0.8 + r() * 0.2); const x = 350 + (h / 25) * 380, y = 440 - amp * 160; d += `M${f(x)},440V${f(y)}`; dots += `M${f(x + 2.6)},${f(y)}A2.6,2.6 0 1 1 ${f(x - 2.6)},${f(y)}A2.6,2.6 0 1 1 ${f(x + 2.6)},${f(y)}Z`; }
  // 6. enveloppes ADSR et LFO
  d += axes(800, 270, 360, 80, 6, 2);
  d += `M800,350L850,282L900,300L1030,300L1110,350`;
  d += wave(800, 365, 360, 76, (u) => Math.sin(u * Math.PI * 4) * (1 - u * 0.6));
  // marques de repérage « + » aux coins
  for (const [x, y] of [[20, 20], [1180, 20], [20, 460], [1180, 460], [600, 20], [600, 460]]) d += `M${x - 6},${y}H${x + 6}M${x},${y - 6}V${y + 6}`;
  return wrap(W, H, `<path d="${d}"/><path d="${dots}" stroke="none" fill="${IV}"/>`);
}

// ---------- plan de câblage ----------
function patch() {
  const W = 1200, H = 480, r = rng(53);
  let d = '', solid = '';
  const circle = (x, y, rr) => `M${f(x + rr)},${f(y)}A${f(rr)},${f(rr)} 0 1 1 ${f(x - rr)},${f(y)}A${f(rr)},${f(rr)} 0 1 1 ${f(x + rr)},${f(y)}`;
  const jack = (x, y) => { d += circle(x, y, 11) + circle(x, y, 6); solid += circle(x, y, 2.2) + 'Z'; };
  const knob = (x, y, rr, a) => { d += circle(x, y, rr) + circle(x, y, rr * 0.55); d += `M${f(x + Math.cos(a) * rr * 0.2)},${f(y + Math.sin(a) * rr * 0.2)}L${f(x + Math.cos(a) * rr * 0.98)},${f(y + Math.sin(a) * rr * 0.98)}`; for (let i = 0; i <= 10; i++) { const t = -2.4 + (i / 10) * 4.9; d += `M${f(x + Math.cos(t) * (rr + 4))},${f(y + Math.sin(t) * (rr + 4))}L${f(x + Math.cos(t) * (rr + 8))},${f(y + Math.sin(t) * (rr + 8))}`; } };
  const pedal = (x, y, w, h, nk) => {
    d += `M${x},${y}h${w}v${h}h${-w}Z`;
    d += `M${x + 6},${y + 6}h${w - 12}v${h - 12}h${-(w - 12)}Z`;
    for (let i = 0; i < nk; i++) knob(x + w * ((i + 1) / (nk + 1)), y + h * 0.26, Math.min(15, w * 0.1), r() * 6.28);
    d += circle(x + w / 2, y + h * 0.74, Math.min(18, w * 0.13));
    d += `M${x + w / 2 - 8},${y + h * 0.74}h16`;
    d += `M${x - 8},${y + h * 0.38}h8M${x + w},${y + h * 0.38}h8`; // entrée / sortie
    return [[x - 8, y + h * 0.38], [x + w + 8, y + h * 0.38]];
  };
  // planche
  d += `M30,60H1170V430H30Z`;
  d += `M30,70H1170M30,420H1170`;
  const row1 = [], row2 = [];
  let x = 70;
  for (let i = 0; i < 6; i++) { const w = 120 + r() * 70; row1.push(pedal(x, 90, w, 130, 2 + (i % 3))); x += w + 70; if (x > 980) break; }
  x = 90;
  for (let i = 0; i < 6; i++) { const w = 110 + r() * 80; row2.push(pedal(x, 270, w, 130, 2 + (i % 3))); x += w + 70; if (x > 980) break; }
  // câbles de patch : ligne 1 gauche→droite, retour, ligne 2 droite→gauche
  const cable = (a, b, sag) => {
    const dir = Math.sign(b[0] - a[0]) || 1, dx = Math.min(46, Math.abs(b[0] - a[0]) * 0.45);
    d += `M${f(a[0])},${f(a[1])}C${f(a[0] + dir * dx)},${f(a[1] + sag)} ${f(b[0] - dir * dx)},${f(b[1] + sag)} ${f(b[0])},${f(b[1])}`;
    d += `M${f(a[0])},${f(a[1] - 5)}v10M${f(b[0])},${f(b[1] - 5)}v10`; // embouts jack
    jack(a[0], a[1]); jack(b[0], b[1]);
  };
  for (let i = 0; i < row1.length - 1; i++) cable(row1[i][1], row1[i + 1][0], 40 + r() * 18);
  const last1 = row1[row1.length - 1][1], in2 = row2[row2.length - 1][1];
  d += `M${f(last1[0])},${f(last1[1])}C${f(last1[0] + 80)},${f(last1[1])} ${f(in2[0] + 90)},${f(in2[1] - 100)} ${f(in2[0])},${f(in2[1])}`;
  for (let i = row2.length - 1; i > 0; i--) cable(row2[i][0], row2[i - 1][1], 40 + r() * 16);
  // entrée guitare / sortie ampli
  d += `M0,${f(row1[0][0][1])}H${f(row1[0][0][0])}`;
  jack(row1[0][0][0], row1[0][0][1]);
  d += `M0,${f(row2[0][0][1])}H${f(row2[0][0][0])}`;
  jack(row2[0][0][0], row2[0][0][1]);
  // pastilles d'ordre (disques pleins, sans texte)
  let n = 0;
  for (const seg of [...row1, ...row2]) { n++; const px = seg[0][0] + 24, py = seg === row1[0] ? 80 : seg[0][1] - 54; solid += circle(px, py, 6) + 'Z'; d += circle(px, py, 10); }
  // potentiomètre détaillé en bas à droite
  knob(1110, 448, 16, 5.2);
  return wrap(W, H, `<path d="${d}"/><path d="${solid}" fill="${IV}" stroke="none"/>`);
}

function roseOnly() {
  const W = 600;
  return wrap(W, W, `<path d="${rose(300, 300, 260, 16)}"/>`);
}

const files = {}; // gravures circulaires et schémas retirés de l'interface (demande du 7 déc.) : aucun fichier généré
for (const [name, svg] of Object.entries(files)) { writeFileSync(join(OUT, name), svg); console.log(name.padEnd(24), (svg.length / 1024).toFixed(0).padStart(4), 'Ko'); }
