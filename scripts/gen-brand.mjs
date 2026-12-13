// Prépare les logos BUBU LARSEN à partir des fichiers fournis (assets/brand/source-*) :
// luminance → transparence (encre ivoire sur fond transparent), recadrage, tailles d'usage, icônes PWA / Tauri.
// Les sources originales ne sont jamais modifiées.
import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let sharp;
try { sharp = (await import('sharp')).default; } catch { sharp = createRequire('/opt/npm-tools/')('sharp'); }

const SRC = join(ROOT, 'assets', 'brand');
const OUT = join(ROOT, 'app', 'assets', 'brand');
mkdirSync(OUT, { recursive: true });
const INK = [233, 230, 223]; // --ivoire

/** Image claire sur fond noir → PNG RGBA : encre ivoire, alpha = luminance (seuils anti-bruit JPEG). */
async function inkOnAlpha(input, { crop = null, width = null, lo = 38, hi = 190, trim = true } = {}) {
  let img = sharp(input);
  if (crop) img = img.extract(crop);
  const { data, info } = await img.greyscale().raw().toBuffer({ resolveWithObject: true });
  const rgba = Buffer.alloc(info.width * info.height * 4);
  for (let i = 0; i < data.length; i++) {
    const a = Math.max(0, Math.min(1, (data[i] - lo) / (hi - lo)));
    rgba[i * 4] = INK[0]; rgba[i * 4 + 1] = INK[1]; rgba[i * 4 + 2] = INK[2]; rgba[i * 4 + 3] = Math.round(a * 255);
  }
  let out = sharp(rgba, { raw: { width: info.width, height: info.height, channels: 4 } });
  if (trim) { const t = await out.png().toBuffer(); out = sharp(t).trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 8 }); }
  if (width) out = out.resize({ width, withoutEnlargement: false, kernel: 'lanczos3' });
  return out.png({ compressionLevel: 9 }).toBuffer();
}

const put = (name, buf) => { writeFileSync(join(OUT, name), buf); console.log(name.padEnd(30), (buf.length / 1024).toFixed(1).padStart(7), 'Ko'); };

const sheet = join(SRC, 'source-planche-logos.png');
const main = join(SRC, 'source-logo-principal.jpg');
const dad = join(SRC, 'source-logo-pere.jpg');
for (const f of [sheet, main, dad]) if (!existsSync(f)) throw new Error(`Source manquante : ${f}`);

put('bubu-logo.png', await inkOnAlpha(main, { width: 1000 }));
put('bubu-logo-sm.png', await inkOnAlpha(main, { width: 420 }));
const emblem = await inkOnAlpha(sheet, { crop: { left: 900, top: 40, width: 620, height: 530 }, width: 720 });
put('bubu-emblem.png', emblem);
put('bubu-lockup.png', await inkOnAlpha(sheet, { crop: { left: 225, top: 575, width: 1085, height: 160 }, width: 900 }));
put('label-pere.png', await inkOnAlpha(dad, { width: 360, lo: 60, hi: 200, trim: true }));

// ---------- icônes : emblème ivoire sur fond #111, marge de sécurité ----------
const ICONS = join(ROOT, 'app', 'assets', 'icons');
const TAURI = join(ROOT, 'src-tauri', 'icons');
mkdirSync(ICONS, { recursive: true }); mkdirSync(TAURI, { recursive: true });
async function iconPng(size, fill) {
  const inner = Math.round(size * fill);
  const e = await sharp(emblem).resize({ width: inner, height: inner, fit: 'inside' }).toBuffer();
  return sharp({ create: { width: size, height: size, channels: 4, background: '#11100F' } }).composite([{ input: e, gravity: 'centre' }]).png({ compressionLevel: 9 }).toBuffer();
}
const w = (dir, name, buf) => { writeFileSync(join(dir, name), buf); console.log(name.padEnd(30), (buf.length / 1024).toFixed(1).padStart(7), 'Ko'); };
w(ICONS, 'icon-192.png', await iconPng(192, 0.86));
w(ICONS, 'icon-512.png', await iconPng(512, 0.86));
w(ICONS, 'maskable-192.png', await iconPng(192, 0.6));
w(ICONS, 'maskable-512.png', await iconPng(512, 0.6));
w(ICONS, 'apple-touch-icon.png', await iconPng(180, 0.7));
w(ICONS, 'favicon-32.png', await iconPng(32, 0.94));
for (const [name, s] of Object.entries({ '32x32.png': 32, '128x128.png': 128, '128x128@2x.png': 256, 'icon.png': 1024 })) w(TAURI, name, await iconPng(s, 0.86));
const chunks = [];
for (const [type, s] of [['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024]]) {
  const data = await iconPng(s, 0.86);
  const head = Buffer.alloc(8); head.write(type, 0, 'ascii'); head.writeUInt32BE(data.length + 8, 4);
  chunks.push(head, data);
}
const body = Buffer.concat(chunks);
const header = Buffer.alloc(8); header.write('icns', 0, 'ascii'); header.writeUInt32BE(body.length + 8, 4);
w(TAURI, 'icon.icns', Buffer.concat([header, body]));
