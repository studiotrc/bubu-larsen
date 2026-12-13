// Écrivains audio PURS : WAV (PCM 16/24 bits ou flottant 32) et AIFF (PCM 16/24 bits, big-endian).
// channels : tableau de Float32Array de même longueur (mono = 1 élément). Aucune dépendance.

const clamp = (x) => (x > 1 ? 1 : x < -1 ? -1 : x);
const ascii = (view, off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };

function checkChannels(channels) {
  if (!channels?.length) throw new Error('Aucun canal audio');
  const n = channels[0].length;
  if (channels.some((c) => c.length !== n)) throw new Error('Canaux de longueurs différentes');
  return n;
}

export function encodeWav(channels, sampleRate, { bits = 16 } = {}) {
  const n = checkChannels(channels), nc = channels.length;
  const float = bits === 32;
  const bps = bits / 8, dataLen = n * nc * bps;
  const buf = new ArrayBuffer(44 + dataLen + (dataLen % 2));
  const v = new DataView(buf);
  ascii(v, 0, 'RIFF'); v.setUint32(4, buf.byteLength - 8, true); ascii(v, 8, 'WAVE');
  ascii(v, 12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, float ? 3 : 1, true); v.setUint16(22, nc, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * nc * bps, true); v.setUint16(32, nc * bps, true); v.setUint16(34, bits, true);
  ascii(v, 36, 'data'); v.setUint32(40, dataLen, true);
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < nc; c++) {
    const x = clamp(channels[c][i]);
    if (float) { v.setFloat32(o, x, true); o += 4; }
    else if (bits === 24) { const q = Math.round(x * 8388607); v.setUint8(o, q & 255); v.setUint8(o + 1, (q >> 8) & 255); v.setUint8(o + 2, (q >> 16) & 255); o += 3; }
    else { v.setInt16(o, Math.round(x * 32767), true); o += 2; }
  }
  return new Uint8Array(buf);
}

/** Flottant IEEE 754 80 bits (fréquence d'échantillonnage AIFF). */
function writeExtended(view, off, value) {
  let exp = 0, mant = value;
  if (value === 0) { for (let i = 0; i < 10; i++) view.setUint8(off + i, 0); return; }
  while (mant >= 2) { mant /= 2; exp++; }
  while (mant < 1) { mant *= 2; exp--; }
  const e = exp + 16383;
  view.setUint16(off, e, false);
  const hi = Math.floor(mant * 2 ** 31) >>> 0;       // bit entier explicite + 31 bits
  const lo = Math.floor((mant * 2 ** 31 - hi) * 2 ** 32) >>> 0;
  view.setUint32(off + 2, hi, false); view.setUint32(off + 6, lo, false);
}

export function encodeAiff(channels, sampleRate, { bits = 16 } = {}) {
  if (bits !== 16 && bits !== 24) throw new Error('AIFF : 16 ou 24 bits');
  const n = checkChannels(channels), nc = channels.length, bps = bits / 8;
  const dataLen = n * nc * bps;
  const ssnd = 8 + dataLen;
  const total = 4 + (8 + 18) + (8 + ssnd + (ssnd % 2));
  const buf = new ArrayBuffer(8 + total);
  const v = new DataView(buf);
  ascii(v, 0, 'FORM'); v.setUint32(4, total, false); ascii(v, 8, 'AIFF');
  ascii(v, 12, 'COMM'); v.setUint32(16, 18, false); v.setUint16(20, nc, false); v.setUint32(22, n, false); v.setUint16(26, bits, false); writeExtended(v, 28, sampleRate);
  ascii(v, 38, 'SSND'); v.setUint32(42, ssnd, false); v.setUint32(46, 0, false); v.setUint32(50, 0, false);
  let o = 54;
  for (let i = 0; i < n; i++) for (let c = 0; c < nc; c++) {
    const x = clamp(channels[c][i]);
    if (bits === 24) { const q = Math.round(x * 8388607); v.setUint8(o, (q >> 16) & 255); v.setUint8(o + 1, (q >> 8) & 255); v.setUint8(o + 2, q & 255); o += 3; }
    else { v.setInt16(o, Math.round(x * 32767), false); o += 2; }
  }
  return new Uint8Array(buf);
}

/** Relecture minimale (tests et contrôle) : WAV PCM16/24/float32 → { sampleRate, channels } */
export function decodeWav(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Pas un WAV');
  let p = 12, fmt = null, data = null;
  while (p + 8 <= bytes.byteLength) {
    const id = tag(p), len = v.getUint32(p + 4, true);
    if (id === 'fmt ') fmt = { type: v.getUint16(p + 8, true), nc: v.getUint16(p + 10, true), sr: v.getUint32(p + 12, true), bits: v.getUint16(p + 22, true) };
    if (id === 'data') { data = { off: p + 8, len }; break; }
    p += 8 + len + (len % 2);
  }
  if (!fmt || !data) throw new Error('WAV incomplet');
  const bps = fmt.bits / 8, n = Math.floor(data.len / (bps * fmt.nc));
  const channels = Array.from({ length: fmt.nc }, () => new Float32Array(n));
  let o = data.off;
  for (let i = 0; i < n; i++) for (let c = 0; c < fmt.nc; c++) {
    if (fmt.type === 3) { channels[c][i] = v.getFloat32(o, true); o += 4; }
    else if (fmt.bits === 24) { let q = v.getUint8(o) | (v.getUint8(o + 1) << 8) | (v.getUint8(o + 2) << 16); if (q & 0x800000) q |= ~0xffffff; channels[c][i] = q / 8388607; o += 3; }
    else { channels[c][i] = v.getInt16(o, true) / 32767; o += 2; }
  }
  return { sampleRate: fmt.sr, channels };
}
