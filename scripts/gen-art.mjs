// Génère les gravures de l'interface (SVG statiques, déterministes) dans app/assets/art/.
// Style : gravure/linogravure — traits effilés, hachures, encre érodée. Pas de texte (les SVG chargés en <img>
// n'accèdent pas aux polices de la page) : les sceaux avec texte sont dessinés à l'exécution (js/ui/seal.js).
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'app', 'assets', 'art');
mkdirSync(OUT, { recursive: true });

const IV = '#E9E6DF', NO = '#111111', CE = '#77736C';
const f = (n) => Math.round(n * 10) / 10;
const g = (n) => Math.round(n);

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const INK = (id = 'ink', scale = 3.2, seed = 4) => `
<filter id="${id}" x="-4%" y="-4%" width="108%" height="108%" color-interpolation-filters="sRGB">
  <feTurbulence type="fractalNoise" baseFrequency="0.04" numOctaves="3" seed="${seed}" result="n"/>
  <feDisplacementMap in="SourceGraphic" in2="n" scale="${scale}" xChannelSelector="R" yChannelSelector="G" result="d"/>
  <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="${seed + 5}" result="g"/>
  <feColorMatrix in="g" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  14 0 0 0 -3.5" result="holes"/>
  <feComposite in="d" in2="holes" operator="in"/>
</filter>`;

// ---------- primitives de gravure ----------
function stem(r, x, y, ang, len, w0, curl) {
  const n = Math.max(6, Math.round(len / 5));
  const step = len / n;
  const pts = [];
  for (let i = 0; i <= n; i++) {
    pts.push({ x, y, a: ang, w: w0 * Math.pow(1 - i / n, 0.85) + 0.5 });
    ang += curl / n + (r() - 0.5) * 0.09;
    x += Math.cos(ang) * step; y += Math.sin(ang) * step;
  }
  return pts;
}

function polyPath(pts) {
  const L = [], R = [];
  for (const p of pts) {
    const nx = -Math.sin(p.a), ny = Math.cos(p.a);
    L.push(`${f(p.x + (nx * p.w) / 2)},${f(p.y + (ny * p.w) / 2)}`);
    R.push(`${f(p.x - (nx * p.w) / 2)},${f(p.y - (ny * p.w) / 2)}`);
  }
  return `M${L.join('L')}L${R.reverse().join('L')}Z`;
}

function stemHatch(pts, side = 1) {
  let d = '';
  for (let i = 1; i < pts.length - 1; i += 1) {
    const p = pts[i];
    if (p.w < 2.4) continue;
    const nx = -Math.sin(p.a) * side, ny = Math.cos(p.a) * side;
    const a = p.w / 2, b = p.w * 0.12;
    d += `M${g(p.x + nx * a)},${g(p.y + ny * a)}L${g(p.x + nx * b + Math.cos(p.a) * 2)},${g(p.y + ny * b + Math.sin(p.a) * 2)}`;
  }
  return d;
}

function leaf(x, y, ang, L, W) {
  const c = Math.cos(ang), s = Math.sin(ang);
  const px = -s, py = c;
  const tipx = x + c * L, tipy = y + s * L;
  const m = (t, k) => `${f(x + c * L * t + px * W * k)},${f(y + s * L * t + py * W * k)}`;
  const body = `M${f(x)},${f(y)}C${m(0.25, 1)} ${m(0.7, 0.9)} ${f(tipx)},${f(tipy)}C${m(0.7, -0.9)} ${m(0.25, -1)} ${f(x)},${f(y)}Z`;
  let hatch = `M${g(x + c * 2)},${g(y + s * 2)}L${g(x + c * L * 0.88)},${g(y + s * L * 0.88)}`; // nervure
  const k = Math.max(2, Math.round(L / 10));
  for (let i = 1; i <= k; i++) {
    const t = i / (k + 1);
    const half = W * 0.9 * Math.sin(Math.PI * Math.min(1, t * 1.05));
    hatch += `M${g(x + c * L * t)},${g(y + s * L * t)}L${g(x + c * L * (t + 0.12) + px * half * 0.85)},${g(y + s * L * (t + 0.12) + py * half * 0.85)}`;
  }
  return { body, hatch };
}

function ear(r, x, y, ang, L) {
  let body = '', hatch = '';
  const n = 7;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const px = x + Math.cos(ang) * L * t, py = y + Math.sin(ang) * L * t;
    for (const side of [-1, 1]) {
      const l = leaf(px, py, ang + side * (0.55 + r() * 0.15), L * 0.3 * (1 - t * 0.5), L * 0.075);
      body += l.body; hatch += l.hatch;
    }
    // barbes fines
    hatch += `M${g(px)},${g(py)}L${g(px + Math.cos(ang + 0.2) * L * 0.55)},${g(py + Math.sin(ang + 0.2) * L * 0.55)}`;
  }
  return { body, hatch };
}

class Plate {
  constructor() { this.fill = ''; this.carve = ''; this.line = ''; }
  addStem(pts) { this.fill += polyPath(pts); this.carve += stemHatch(pts, 1); }
  addLeaf(l) { this.fill += l.body; this.carve += l.hatch; }
}

function branchTree(r, plate, x, y, ang, len, w0, curl, depth, leafScale) {
  const pts = stem(r, x, y, ang, len, w0, curl);
  plate.addStem(pts);
  let gap = 0;
  for (let i = 3; i < pts.length - 2; i++) {
    gap -= 1;
    if (gap > 0) continue;
    gap = 4 + Math.floor(r() * 4);
    const p = pts[i];
    const side = r() < 0.5 ? -1 : 1;
    const L = (22 + r() * 30) * leafScale * (1 - (i / pts.length) * 0.4);
    plate.addLeaf(leaf(p.x, p.y, p.a + side * (0.45 + r() * 0.5), L, L * 0.17));
    if (depth > 0 && r() < 0.12 && p.w > 2.6) branchTree(r, plate, p.x, p.y, p.a - side * (0.5 + r() * 0.4), len * (0.26 + r() * 0.14), p.w * 0.55, side * (r() - 0.3) * 0.9, depth - 1, leafScale * 0.8);
  }
  const end = pts[pts.length - 1];
  if (depth === 0 || r() < 0.4) {
    const e = ear(r, end.x, end.y, end.a, 52 * leafScale);
    plate.fill += e.body; plate.carve += e.hatch;
  }
}

// ---------- disque central (hachures de gravure) ----------
function shadedSphere(cx, cy, rad, spacing, light = { x: -0.5, y: -0.6 }) {
  let fillPaths = '';
  const lx = light.x, ly = light.y, lz = Math.sqrt(Math.max(0, 1 - lx * lx - ly * ly));
  for (let y = -rad + spacing / 2; y < rad; y += spacing) {
    const half = Math.sqrt(rad * rad - y * y);
    // éclairage au centre de la corde
    const nx = 0, ny = y / rad, nz = Math.sqrt(Math.max(0, 1 - ny * ny));
    const lam = Math.max(0, nx * lx + ny * ly + nz * lz);
    const w = Math.max(0.5, spacing * (1 - lam * 0.92));
    fillPaths += `M${f(cx - half)},${f(cy + y - w / 2)}H${f(cx + half)}V${f(cy + y + w / 2)}H${f(cx - half)}Z`;
  }
  return fillPaths;
}

const ticks = (cx, cy, r0, r1, n, every = 6) => {
  let d = '';
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const rr = i % every === 0 ? r1 : r0 + (r1 - r0) * 0.55;
    d += `M${f(cx + Math.cos(a) * r0)},${f(cy + Math.sin(a) * r0)}L${f(cx + Math.cos(a) * rr)},${f(cy + Math.sin(a) * rr)}`;
  }
  return d;
};

function wreath(kind, seed) {
  const r = rng(seed);
  const cx = 400, cy = 400, R = 255;
  const plate = new Plate();
  const N = 13;
  for (let k = 0; k < N; k++) {
    const th = (k / N) * Math.PI * 2 + (r() - 0.5) * 0.25;
    const dir = k % 3 === 2 ? -1 : 1; // quelques brins en sens inverse : effet tressé
    const Rk = R + (r() - 0.5) * 46;
    const x = cx + Math.cos(th) * Rk, y = cy + Math.sin(th) * Rk;
    const len = 330 + r() * 160;
    branchTree(r, plate, x, y, th + (dir * Math.PI) / 2 + (r() - 0.5) * 0.18, len, 9 + r() * 5, (dir * len) / Rk, 1, 1);
  }

  let centerFill = '', centerLine = '', centerCarve = '';
  const rc = 128;
  if (kind === 'vault') {
    // croissant hachuré (la voûte)
    centerFill = shadedSphere(cx, cy, rc, 5.2);
  } else if (kind === 'lab') {
    // anneau spectral : 180 rayons de longueurs lissées
    let v = 0.5;
    for (let i = 0; i < 180; i++) {
      v = Math.max(0.12, Math.min(1, v + (r() - 0.5) * 0.5));
      const a = (i / 180) * Math.PI * 2;
      const r0 = 52, r1 = r0 + 14 + v * 74;
      centerLine += `M${f(cx + Math.cos(a) * r0)},${f(cy + Math.sin(a) * r0)}L${f(cx + Math.cos(a) * r1)},${f(cy + Math.sin(a) * r1)}`;
    }
  } else {
    // disque à sillons (l'archive)
    for (let rr = 46; rr <= 126; rr += 3.4 + r() * 1.6) {
      centerFill += `M${f(cx - rr)},${f(cy)}a${f(rr)},${f(rr)} 0 1 0 ${f(rr * 2)},0a${f(rr)},${f(rr)} 0 1 0 ${f(-rr * 2)},0Z`;
    }
  }

  const clip = kind === 'vault'
    ? `<clipPath id="crescent"><path clip-rule="evenodd" d="M${cx - rc},${cy}a${rc},${rc} 0 1 0 ${rc * 2},0a${rc},${rc} 0 1 0 ${-rc * 2},0Z M${cx - rc + 56},${cy - 20}a${rc * 0.95},${rc * 0.95} 0 1 0 ${rc * 1.9},0a${rc * 0.95},${rc * 0.95} 0 1 0 ${-rc * 1.9},0Z"/></clipPath>`
    : '';

  const center = kind === 'vault'
    ? `<g clip-path="url(#crescent)"><path d="${centerFill}" fill="${IV}"/></g>`
    : kind === 'lab'
      ? `<path d="${centerLine}" stroke="${IV}" stroke-width="2.4" stroke-linecap="round" fill="none"/><circle cx="${cx}" cy="${cy}" r="44" fill="none" stroke="${IV}" stroke-width="2"/><circle cx="${cx}" cy="${cy}" r="8" fill="${IV}"/>`
      : `<path d="${centerFill}" fill="none" stroke="${IV}" stroke-width="1.5" stroke-linecap="butt"/><circle cx="${cx}" cy="${cy}" r="30" fill="${IV}"/><circle cx="${cx}" cy="${cy}" r="30" fill="none" stroke="${NO}" stroke-width="1.3" stroke-dasharray="3 3" transform="scale(.7) translate(171,171)"/><circle cx="${cx}" cy="${cy}" r="5" fill="${NO}"/>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800" width="800" height="800">
<defs>${INK('ink', 3, seed)}${clip}<clipPath id="ring"><circle cx="400" cy="400" r="350"/></clipPath></defs>
<rect width="800" height="800" fill="${NO}"/>
<g filter="url(#ink)">
  <circle cx="400" cy="400" r="388" fill="none" stroke="${IV}" stroke-width="5"/>
  <circle cx="400" cy="400" r="376" fill="none" stroke="${IV}" stroke-width="1.6"/>
  <path d="${ticks(400, 400, 354, 372, 120, 5)}" stroke="${IV}" stroke-width="1.8" fill="none"/>
  <g clip-path="url(#ring)">
  <path d="${plate.fill}" fill="${IV}"/>
  <path d="${plate.carve}" stroke="${NO}" stroke-width="0.95" stroke-linecap="round" fill="none"/>
  </g>
  <circle cx="400" cy="400" r="${rc + 14}" fill="${NO}"/>
  ${center}
</g>
</svg>`;
}

// ---------- hampes verticales érodées (écho à « On Your Knees ») ----------
function shafts({ count = 11, W = 1200, H = 760, seed = 21, color = CE, id = 'ink2' } = {}) {
  const r = rng(seed);
  let d = '';
  const gap = W / (count + 1);
  const noise1 = (ph) => (y) => Math.sin(y * 0.021 + ph) * 3.4 + Math.sin(y * 0.083 + ph * 2) * 1.6 + (r() - 0.5) * 1.8;
  for (let i = 0; i < count; i++) {
    const xc = gap * (i + 1) + (r() - 0.5) * 18;
    const top = 30 + r() * 46;
    const len = H * (0.62 + r() * 0.3);
    const w0 = 15 + r() * 15;
    const type = i % 5 === 3 ? 'leaf' : i % 5 === 1 ? 'fork' : i % 5 === 4 ? 'cut' : 'point';
    const nL = noise1(r() * 9), nR = noise1(r() * 9);
    const steps = 46;
    const L = [], R = [];
    const bodyEnd = type === 'point' ? 0.8 : type === 'cut' ? 1 : 0.84;
    for (let s = 0; s <= steps; s++) {
      const t = (s / steps) * bodyEnd;
      const y = top + len * t;
      let w = w0 * (1 - 0.22 * t) + (r() - 0.5) * 1.2;
      if (type === 'leaf' && t > 0.6) w *= 1 + 1.2 * Math.sin(((t - 0.6) / 0.24) * Math.PI * 0.5);
      L.push(`${f(xc - w / 2 + nL(y))},${f(y)}`);
      R.push(`${f(xc + w / 2 + nR(y))},${f(y)}`);
    }
    const lastY = top + len * bodyEnd;
    const wEnd = w0 * (1 - 0.22 * bodyEnd) * (type === 'leaf' ? 2.2 : 1);
    if (type === 'point' || type === 'leaf') {
      const tip = `${f(xc + (r() - 0.5) * 6)},${f(top + len)}`;
      d += `M${L.join('L')}L${tip}L${R.reverse().join('L')}Z`;
    } else if (type === 'fork') {
      const y2 = top + len;
      const half = wEnd / 2;
      d += `M${L.join('L')}L${f(xc - half * 0.1)},${f(lastY + 26)}L${f(xc - half * 0.55)},${f(y2)}L${f(xc - half * 0.05)},${f(lastY + 34)}L${f(xc + half * 0.05)},${f(lastY + 34)}L${f(xc + half * 0.55)},${f(y2)}L${f(xc + half * 0.1)},${f(lastY + 26)}L${R.reverse().join('L')}Z`;
    } else {
      d += `M${L.join('L')}L${f(xc + wEnd * 0.3)},${f(lastY + 8)}L${R.reverse().join('L')}Z`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" preserveAspectRatio="xMidYMin slice">
<defs>${INK(id, 4.2, seed)}</defs>
<g filter="url(#${id})"><path d="${d}" fill="${color}"/></g>
</svg>`;
}

// ---------- emblème / icône (net, sans filtre : lisible à 48 px) ----------
function emblem({ size = 512, maskable = false } = {}) {
  const r = rng(77);
  const c = size / 2;
  const R = size * (maskable ? 0.30 : 0.42);
  const sh = [];
  const n = 7;
  const span = R * 1.25;
  for (let i = 0; i < n; i++) {
    const x = c - span / 2 + (span / (n - 1)) * i;
    const h = R * (0.9 + r() * 0.55);
    const w = R * 0.1 + r() * R * 0.04;
    const top = c - R * 0.78 + r() * R * 0.18;
    const tipType = i % 3;
    const bot = top + h;
    if (tipType === 0) sh.push(`M${f(x - w / 2)},${f(top)}L${f(x + w / 2)},${f(top)}L${f(x + w * 0.35)},${f(bot - w * 2.5)}L${f(x)},${f(bot)}L${f(x - w * 0.35)},${f(bot - w * 2.5)}Z`);
    else if (tipType === 1) sh.push(`M${f(x - w / 2)},${f(top)}L${f(x + w / 2)},${f(top)}L${f(x + w * 0.6)},${f(bot - w * 3)}L${f(x + w * 1.4)},${f(bot - w * 1.2)}L${f(x)},${f(bot)}L${f(x - w * 1.4)},${f(bot - w * 1.2)}L${f(x - w * 0.6)},${f(bot - w * 3)}Z`);
    else sh.push(`M${f(x - w / 2)},${f(top)}L${f(x + w / 2)},${f(top)}L${f(x + w / 2)},${f(bot - w * 1.5)}L${f(x + w * 0.1)},${f(bot)}L${f(x - w / 2)},${f(bot - w * 1.5)}Z`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">
<rect width="${size}" height="${size}" fill="${NO}"/>
<circle cx="${c}" cy="${c}" r="${R * 1.1}" fill="none" stroke="${IV}" stroke-width="${size * 0.018}"/>
<circle cx="${c}" cy="${c}" r="${R * 1.1 - size * 0.04}" fill="none" stroke="${IV}" stroke-width="${size * 0.006}"/>
<path d="${sh.join('')}" fill="${IV}"/>
<path d="M${f(c - R * 0.9)},${f(c + R * 0.9)}H${f(c + R * 0.9)}" stroke="${IV}" stroke-width="${size * 0.012}"/>
</svg>`;
}

const files = {
  'emblem.svg': emblem({}),
  'emblem-maskable.svg': emblem({ maskable: true }),
};
for (const [name, svg] of Object.entries(files)) {
  writeFileSync(join(OUT, name), svg);
  console.log(name.padEnd(24), (svg.length / 1024).toFixed(0).padStart(4), 'Ko');
}
