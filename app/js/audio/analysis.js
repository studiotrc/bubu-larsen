// Analyse audio hors ligne (FFT maison, aucune dépendance). Toutes les fonctions travaillent sur des Float32Array mono.
// Les estimations (tempo, tonalité) sont INDICATIVES : une guitare saturée accordée bas reste un cas difficile.

export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

const hannCache = new Map();
export function hann(n) {
  if (!hannCache.has(n)) { const w = new Float32Array(n); for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)); hannCache.set(n, w); }
  return hannCache.get(n);
}

export function toMono(channels) {
  if (channels.length === 1) return channels[0];
  const out = new Float32Array(channels[0].length);
  for (const c of channels) for (let i = 0; i < out.length; i++) out[i] += c[i] / channels.length;
  return out;
}

const db = (x) => (x > 1e-9 ? 20 * Math.log10(x) : -Infinity);

export function levels(data) {
  let peak = 0, sum = 0, dc = 0, clips = 0;
  for (let i = 0; i < data.length; i++) {
    const v = data[i], a = Math.abs(v);
    if (a > peak) peak = a;
    if (a >= 0.999) clips++;
    sum += v * v; dc += v;
  }
  const rms = Math.sqrt(sum / Math.max(1, data.length));
  return { peak, rms, peakDb: db(peak), rmsDb: db(rms), crestDb: db(peak) - db(rms), clips, dc: dc / Math.max(1, data.length), samples: data.length };
}

/** Enveloppe d'affichage : n valeurs entières 0..255 (crête absolue par tranche). */
export function peaksOf(data, n = 600) {
  const out = new Array(n).fill(0);
  const step = data.length / n;
  for (let b = 0; b < n; b++) {
    let m = 0;
    const s = Math.floor(b * step), e = Math.min(data.length, Math.floor((b + 1) * step) || s + 1);
    for (let i = s; i < e; i++) { const a = Math.abs(data[i]); if (a > m) m = a; }
    out[b] = Math.min(255, Math.round(m * 255));
  }
  return out;
}

/** Spectre moyen en bandes log (dB relatifs) + centroïde spectral. */
export function spectrum(data, sr, { bands = 32, fMin = 30, fMax = 16000, frame = 4096, maxFrames = 160 } = {}) {
  const hop = frame / 2;
  const total = Math.max(1, Math.floor((data.length - frame) / hop) + 1);
  const stride = Math.max(1, Math.floor(total / maxFrames));
  const w = hann(frame);
  const power = new Float64Array(frame / 2);
  const re = new Float32Array(frame), im = new Float32Array(frame);
  let used = 0;
  for (let f = 0; f < total; f += stride) {
    const off = f * hop;
    if (off + frame > data.length && total > 1) break;
    for (let i = 0; i < frame; i++) { re[i] = (data[off + i] || 0) * w[i]; im[i] = 0; }
    fft(re, im);
    for (let k = 0; k < frame / 2; k++) power[k] += re[k] * re[k] + im[k] * im[k];
    used++;
  }
  const binHz = sr / frame;
  const edges = Array.from({ length: bands + 1 }, (_, i) => fMin * (Math.min(fMax, sr / 2) / fMin) ** (i / bands));
  const bandPow = new Array(bands).fill(0);
  let num = 0, den = 0;
  for (let k = 1; k < frame / 2; k++) {
    const f = k * binHz;
    if (f < fMin || f > Math.min(fMax, sr / 2)) continue;
    const p = power[k] / Math.max(1, used);
    num += f * p; den += p;
    let b = 0;
    while (b < bands - 1 && f >= edges[b + 1]) b++;
    bandPow[b] += p;
  }
  const bandDb = bandPow.map((p) => (p > 0 ? 10 * Math.log10(p) : -Infinity));
  const max = Math.max(...bandDb);
  return {
    freqs: edges.slice(0, bands).map((e, i) => Math.sqrt(e * edges[i + 1])),
    db: bandDb,
    rel: bandDb.map((v) => (isFinite(v) ? Math.max(-60, v - max) : -60)),
    centroid: den > 0 ? num / den : 0,
  };
}

/** Flux d'attaques (énergie en log, dérivée positive, moyenne locale ~1 s retirée). Base du tempo, des variations et du chiffrage. */
export function onsetEnvelope(data, sr) {
  const hop = Math.max(64, Math.round(sr * 0.0116));
  const win = hop * 2;
  const nFrames = Math.floor((data.length - win) / hop);
  if (nFrames < 64) return null;
  const env = new Float32Array(nFrames);
  for (let f = 0; f < nFrames; f++) {
    let s = 0;
    const o = f * hop;
    for (let i = 0; i < win; i++) s += data[o + i] * data[o + i];
    env[f] = Math.log1p(100 * Math.sqrt(s / win));
  }
  const fps = sr / hop;
  const onset = new Float32Array(nFrames);
  for (let i = 1; i < nFrames; i++) onset[i] = Math.max(0, env[i] - env[i - 1]);
  const w = Math.round(fps);
  let run = 0;
  const cleaned = new Float32Array(nFrames);
  for (let i = 0; i < nFrames; i++) {
    run += onset[i];
    if (i >= w) run -= onset[i - w];
    cleaned[i] = Math.max(0, onset[i] - run / Math.min(i + 1, w));
  }
  return { cleaned, fps, nFrames };
}

/** Tempo indicatif par autocorrélation du flux d'énergie. Renvoie le meilleur BPM + les octaves voisines. */
export function estimateTempo(data, sr, { min = 40, max = 220 } = {}) {
  const oe = onsetEnvelope(data, sr);
  if (!oe) return { bpm: null, candidates: [], confidence: 0 };
  const { cleaned, fps, nFrames } = oe;
  const lagMin = Math.max(2, Math.floor((fps * 60) / max));
  const lagMax = Math.min(nFrames >> 1, Math.ceil((fps * 60) / min));
  const r = new Float64Array(lagMax + 2);
  let r0 = 0;
  for (let i = 0; i < nFrames; i++) r0 += cleaned[i] * cleaned[i];
  if (r0 === 0) return { bpm: null, candidates: [], confidence: 0 };
  for (let lag = lagMin; lag <= lagMax; lag++) {
    let s = 0;
    for (let i = lag; i < nFrames; i++) s += cleaned[i] * cleaned[i - lag];
    r[lag] = s / (nFrames - lag);
  }
  let best = lagMin, bestV = -1, mean = 0;
  for (let lag = lagMin; lag <= lagMax; lag++) { mean += r[lag]; if (r[lag] > bestV) { bestV = r[lag]; best = lag; } }
  mean /= lagMax - lagMin + 1;
  // plus petit lag dont la valeur est proche du maximum ET qui est un pic local
  let pick = best;
  for (let lag = lagMin + 1; lag < best; lag++) {
    if (r[lag] >= 0.92 * bestV && r[lag] >= r[lag - 1] && r[lag] >= r[lag + 1]) { pick = lag; break; }
  }
  const refine = (lag) => {
    const a = r[lag - 1], b = r[lag], c = r[lag + 1];
    const d = a - 2 * b + c;
    return d !== 0 ? lag + (0.5 * (a - c)) / d : lag;
  };
  const toBpm = (lag) => (fps * 60) / lag;
  const bpm = toBpm(refine(pick));
  const cands = [bpm / 2, bpm, bpm * 2].filter((b) => b >= min && b <= max).map((b) => Math.round(b * 10) / 10);
  return { bpm: Math.round(bpm * 10) / 10, candidates: cands, confidence: Math.max(0, Math.min(1, (bestV / (mean || 1) - 1) / 8)) };
}

const KS_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KS_MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function corr(a, b) {
  const n = a.length;
  const ma = a.reduce((s, x) => s + x, 0) / n, mb = b.reduce((s, x) => s + x, 0) / n;
  let num = 0, da = 0, dbb = 0;
  for (let i = 0; i < n; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; dbb += (b[i] - mb) ** 2; }
  return da && dbb ? num / Math.sqrt(da * dbb) : 0;
}

/** Chromagramme moyen (12 classes de hauteur) sur fenêtres longues, adapté aux notes graves. */
export function chroma(data, sr, { frame = 32768, maxFrames = 48, fLo = 55, fHi = 1800 } = {}) {
  const N = frame;
  const total = Math.max(1, Math.floor(data.length / N));
  const stride = Math.max(1, Math.floor(total / maxFrames));
  const w = hann(N);
  const out = new Float64Array(12);
  const re = new Float32Array(N), im = new Float32Array(N);
  let used = 0;
  for (let f = 0; f < total; f += stride) {
    const off = f * N;
    for (let i = 0; i < N; i++) { re[i] = (data[off + i] || 0) * w[i]; im[i] = 0; }
    fft(re, im);
    for (let k = 1; k < N / 2; k++) {
      const hz = (k * sr) / N;
      if (hz < fLo || hz > fHi) continue;
      const midi = 69 + 12 * Math.log2(hz / 440);
      const near = Math.round(midi);
      const cents = Math.abs(midi - near) * 100;
      const wt = Math.max(0, 1 - cents / 50);
      if (wt === 0) continue;
      out[((near % 12) + 12) % 12] += Math.sqrt(Math.hypot(re[k], im[k])) * wt;
    }
    used++;
  }
  return Array.from(out, (v) => v / Math.max(1, used));
}

export function estimateKey(data, sr) {
  const ch = chroma(data, sr);
  const total = ch.reduce((s, x) => s + x, 0);
  if (!total) return { key: null, top: [], chroma: ch };
  const scores = [];
  for (let t = 0; t < 12; t++) {
    const rot = (p) => p.map((_, i) => p[(i - t + 12) % 12]);
    scores.push({ tonic: t, mode: 'major', name: `${NAMES[t]} majeur`, score: corr(ch, rot(KS_MAJOR)) });
    scores.push({ tonic: t, mode: 'minor', name: `${NAMES[t]} mineur`, score: corr(ch, rot(KS_MINOR)) });
  }
  scores.sort((a, b) => b.score - a.score);
  return { key: scores[0], top: scores.slice(0, 3), chroma: ch };
}

/** Hauteur fondamentale par autocorrélation normalisée (précision ~ quelques cents). */
export function detectPitch(buf, sr, { fMin = 40, fMax = 1000 } = {}) {
  const n = Math.min(buf.length, 8192);
  const lagMin = Math.floor(sr / fMax), lagMax = Math.min(n - 1, Math.floor(sr / fMin));
  const r = new Float64Array(lagMax + 2);
  let e0 = 0;
  for (let i = 0; i < n; i++) e0 += buf[i] * buf[i];
  if (e0 < 1e-9) return null;
  for (let lag = lagMin; lag <= lagMax; lag++) {
    let s = 0;
    for (let i = 0; i + lag < n; i++) s += buf[i] * buf[i + lag];
    r[lag] = s;
  }
  let best = lagMin, bv = -Infinity;
  for (let lag = lagMin; lag <= lagMax; lag++) if (r[lag] > bv) { bv = r[lag]; best = lag; }
  // préfère le plus petit lag proche du maximum (évite les sous-octaves)
  for (let lag = lagMin + 1; lag < best; lag++) if (r[lag] > 0.9 * bv && r[lag] >= r[lag - 1] && r[lag] >= r[lag + 1]) { best = lag; break; }
  const a = r[best - 1], b = r[best], c = r[best + 1];
  const d = a - 2 * b + c;
  const lag = d !== 0 ? best + (0.5 * (a - c)) / d : best;
  return sr / lag;
}

/** Décodage navigateur -> mono (limite la durée analysée pour rester fluide). */
export async function decodeToMono(blobOrBuffer, { maxSeconds = 240 } = {}) {
  const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Ctx) throw new Error('Web Audio indisponible.');
  const ab = blobOrBuffer instanceof Blob ? await blobOrBuffer.arrayBuffer() : blobOrBuffer;
  const ctx = new Ctx();
  try {
    const buf = await new Promise((res, rej) => { const p = ctx.decodeAudioData(ab.slice(0), res, rej); p?.then?.(res, rej); });
    const chans = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
    let mono = toMono(chans);
    if (mono.length > maxSeconds * buf.sampleRate) mono = mono.subarray(0, Math.floor(maxSeconds * buf.sampleRate));
    return { data: mono, sampleRate: buf.sampleRate, duration: buf.duration, buffer: buf };
  } finally { ctx.close?.(); }
}

/** Analyse complète d'une prise. */
export function analyze(data, sr) {
  return { levels: levels(data), spectrum: spectrum(data, sr), tempo: estimateTempo(data, sr), key: estimateKey(data, sr), sampleRate: sr, seconds: data.length / sr };
}
