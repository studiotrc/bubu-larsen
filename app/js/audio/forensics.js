// Audio Forensics + outils LIVE — module PUR (Float32Array mono, aucune dépendance DOM) : utilisable dans Node et le navigateur.
// Toutes les valeurs sont MESURÉES sur le signal ; chaque estimation indique sa fiabilité (jamais de valeur inventée).
import { fft, hann, levels } from './analysis.js';

const db = (x) => 20 * Math.log10(Math.max(x, 1e-9));
const pow2 = (n) => { let p = 1; while (p < n) p <<= 1; return p; };
const percentile = (arr, p) => { const a = Float64Array.from(arr).sort(); return a.length ? a[Math.min(a.length - 1, Math.max(0, Math.round(p * (a.length - 1))))] : NaN; };

// ---------- Niveaux par trames ----------
/** RMS (dB) par trames de `ms` millisecondes. */
export function frameLevels(data, sr, ms = 50) {
  const n = Math.max(16, Math.round((sr * ms) / 1000));
  const out = [];
  for (let o = 0; o + n <= data.length; o += n) { let s = 0; for (let i = 0; i < n; i++) s += data[o + i] * data[o + i]; out.push(db(Math.sqrt(s / n))); }
  return out;
}

/**
 * Plancher de bruit = niveau des trames les plus calmes (10e centile). `distinct` indique si le signal contient de vrais passages calmes :
 * si le signal est continu partout, le « plancher » mesuré n'est que son niveau le plus bas et non un bruit de fond.
 */
export function noiseFloor(data, sr) {
  const fl = frameLevels(data, sr, 50);
  if (fl.length < 4) return { floorDb: null, signalDb: null, snrDb: null, dynamicRangeDb: null, distinct: false, frames: fl.length };
  const floorDb = percentile(fl, 0.1), signalDb = percentile(fl, 0.9);
  const lo = percentile(fl, 0.05), hi = percentile(fl, 0.95);
  const shortTermMaxDb = Math.max(...frameLevels(data, sr, 400));
  return { floorDb, signalDb, snrDb: signalDb - floorDb, dynamicRangeDb: hi - lo, distinct: signalDb - floorDb >= 12, shortTermMaxDb, frames: fl.length };
}

// ---------- Transitoires ----------
/** Attaques : montée d'au moins `riseDb` en ~6 ms au-dessus du plancher. Renvoie [{ t, strengthDb, level }] (t en secondes, début de l'attaque). */
export function transients(data, sr, { riseDb = 9, minGapMs = 70 } = {}) {
  const hop = Math.max(8, Math.round(sr * 0.002)), win = hop * 2;
  const nF = Math.floor((data.length - win) / hop);
  if (nF < 8) return [];
  const e = new Float32Array(nF);
  for (let f = 0; f < nF; f++) { let s = 0; const o = f * hop; for (let i = 0; i < win; i++) s += data[o + i] * data[o + i]; e[f] = db(Math.sqrt(s / win)); }
  const floor = percentile(e, 0.1);
  const lag = 3, gap = Math.max(2, Math.round(minGapMs / 2));
  const rise = new Float32Array(nF);
  for (let f = lag; f < nF; f++) rise[f] = e[f] - e[f - lag];
  const out = [];
  for (let f = lag; f < nF - 1; f++) {
    if (rise[f] < riseDb || e[f] < floor + 10) continue;
    let isMax = true;
    for (let k = Math.max(lag, f - gap); k <= Math.min(nF - 1, f + gap); k++) if (rise[k] > rise[f] || (rise[k] === rise[f] && k < f)) { isMax = false; break; }
    if (!isMax) continue;
    // début de l'attaque : on remonte tant que le niveau descend de plus de 3 dB par pas
    let s = f; while (s > 1 && e[s] - e[s - 1] > 3) s--;
    out.push({ t: (s * hop) / sr, strengthDb: rise[f], level: e[f] });
  }
  return out;
}

// ---------- Hauteur fondamentale (YIN) ----------
/**
 * YIN (de Cheveigné & Kawahara) via autocorrélation FFT. Renvoie { f0, confidence 0..1, rms } ; f0 null si le signal est trop faible.
 * confidence = 1 − d'(τ) : au-dessus de ~0.85 la hauteur est fiable ; en dessous (bruit, accord) elle ne doit pas être affichée comme certaine.
 */
export function yin(buf, sr, { fMin = 35, fMax = 1200, threshold = 0.15 } = {}) {
  const N = buf.length;
  const tauMax = Math.min(Math.floor(sr / fMin), Math.floor(N / 2));
  const tauMin = Math.max(2, Math.floor(sr / fMax));
  const W = N - tauMax;
  if (W < 64) return { f0: null, confidence: 0, rms: 0 };
  let e1 = 0; for (let j = 0; j < W; j++) e1 += buf[j] * buf[j];
  let tot = e1; for (let j = W; j < N; j++) tot += buf[j] * buf[j];
  const rms = Math.sqrt(tot / N);
  if (rms < 1e-4) return { f0: null, confidence: 0, rms };
  const M = pow2(N + W);
  const ar = new Float32Array(M), ai = new Float32Array(M), br = new Float32Array(M), bi = new Float32Array(M);
  for (let j = 0; j < W; j++) ar[j] = buf[j];
  for (let j = 0; j < N; j++) br[j] = buf[j];
  fft(ar, ai); fft(br, bi);
  // r = IFFT(conj(A)·B) : IFFT par conjugaison
  const cr = new Float32Array(M), ci = new Float32Array(M);
  for (let k = 0; k < M; k++) { const re = ar[k] * br[k] + ai[k] * bi[k], im = ar[k] * bi[k] - ai[k] * br[k]; cr[k] = re; ci[k] = -im; }
  fft(cr, ci);
  const cum = new Float64Array(N + 1); for (let j = 0; j < N; j++) cum[j + 1] = cum[j] + buf[j] * buf[j];
  const d = new Float64Array(tauMax + 1);
  for (let t = 1; t <= tauMax; t++) { const e2 = cum[t + W] - cum[t]; d[t] = e1 + e2 - 2 * (cr[t] / M); }
  const dp = new Float64Array(tauMax + 1); dp[0] = 1;
  let run = 0;
  for (let t = 1; t <= tauMax; t++) { run += d[t]; dp[t] = run > 0 ? (d[t] * t) / run : 1; }
  let tau = -1;
  for (let t = tauMin; t < tauMax; t++) { if (dp[t] < threshold) { while (t + 1 < tauMax && dp[t + 1] < dp[t]) t++; tau = t; break; } }
  if (tau < 0) { let best = tauMin, bv = Infinity; for (let t = tauMin; t < tauMax; t++) if (dp[t] < bv) { bv = dp[t]; best = t; } if (bv > 0.35) return { f0: null, confidence: Math.max(0, 1 - bv), rms }; tau = best; }
  const a = dp[tau - 1], b = dp[tau], c = dp[tau + 1] ?? b;
  const den = a - 2 * b + c; const x = den !== 0 ? tau + (0.5 * (a - c)) / den : tau;
  return { f0: sr / x, confidence: Math.max(0, Math.min(1, 1 - dp[tau])), rms };
}

/** Fondamentale d'un enregistrement : médiane des fenêtres les plus fortes ; fiabilité = accord des fenêtres (±35 cents) × confiance YIN. */
export function fundamental(data, sr, { win = 8192, windows = 8, fMin = 35, fMax = 1200 } = {}) {
  if (data.length < win) return { f0: null, confidence: 0, windows: 0 };
  const hop = win / 2, cand = [];
  for (let o = 0; o + win <= data.length; o += hop) { let s = 0; for (let i = 0; i < win; i += 4) s += data[o + i] * data[o + i]; cand.push({ o, s }); }
  cand.sort((a, b) => b.s - a.s);
  const res = [];
  for (const c of cand.slice(0, windows)) { const r = yin(data.subarray(c.o, c.o + win), sr, { fMin, fMax }); if (r.f0 && r.confidence > 0.8) res.push(r); }
  if (!res.length) return { f0: null, confidence: 0, windows: 0 };
  const sorted = res.map((r) => r.f0).sort((a, b) => a - b); const med = sorted[Math.floor(sorted.length / 2)];
  const agree = res.filter((r) => Math.abs(1200 * Math.log2(r.f0 / med)) < 35);
  const conf = (agree.length / Math.min(windows, cand.length)) * (agree.reduce((s, r) => s + r.confidence, 0) / agree.length);
  const f0 = agree.reduce((s, r) => s + r.f0, 0) / agree.length;
  return { f0, confidence: Math.min(1, conf), windows: agree.length };
}

// ---------- Spectres ----------
/** Spectre d'amplitude (dBFS d'une sinusoïde) d'une fenêtre, + fréquence par case. */
export function windowSpectrum(data, sr, start, N = 16384) {
  const w = hann(N), re = new Float32Array(N), im = new Float32Array(N);
  for (let i = 0; i < N; i++) re[i] = (data[start + i] || 0) * w[i];
  fft(re, im);
  const out = new Float32Array(N / 2);
  for (let k = 0; k < N / 2; k++) out[k] = db(Math.hypot(re[k], im[k]) / (N / 4));
  return { db: out, binHz: sr / N, N };
}
function loudestWindow(data, N) {
  let best = 0, bv = -1; const hop = Math.max(1, N / 4);
  for (let o = 0; o + N <= data.length; o += hop) { let s = 0; for (let i = 0; i < N; i += 8) s += data[o + i] * data[o + i]; if (s > bv) { bv = s; best = o; } }
  return best;
}

/** Partiels harmoniques 1..16 d'une fondamentale connue : fréquence mesurée, niveau relatif au fondamental, écart en cents à l'harmonique exacte. */
export function partials(data, sr, f0, { count = 16 } = {}) {
  if (!f0) return { partials: [], oddEvenDb: null, stretchCents: null };
  let Nw = 16384; while (Nw > data.length && Nw > 2048) Nw >>= 1;
  const start = data.length > Nw ? loudestWindow(data, Nw) : 0;
  const { db: S, binHz } = windowSpectrum(data, sr, start, Nw);
  const out = [];
  let ref = null;
  for (let n = 1; n <= count; n++) {
    const fn = n * f0; if (fn > sr / 2 - 200) break;
    const lo = Math.max(2, Math.floor((fn * 0.97) / binHz)), hi = Math.min(S.length - 2, Math.ceil((fn * 1.03) / binHz));
    let k = lo; for (let i = lo; i <= hi; i++) if (S[i] > S[k]) k = i;
    const a = S[k - 1], b = S[k], c = S[k + 1], den = a - 2 * b + c;
    const kk = den !== 0 && k > 0 ? k + (0.5 * (a - c)) / den : k;
    const f = kk * binHz;
    const peakDb = den !== 0 ? b - 0.25 * (a - c) * (kk - k) : b; // amplitude interpolée (corrige la perte de crête entre deux cases)
    // niveau « local » : médiane des cases voisines (±40 cases), pour dire si le partiel émerge réellement
    const around = []; for (let i = Math.max(0, k - 40); i < Math.min(S.length, k + 40); i++) if (Math.abs(i - k) > 3) around.push(S[i]);
    const floor = percentile(around, 0.5);
    const present = peakDb - floor >= 10;
    if (n === 1) ref = peakDb;
    out.push({ n, freq: f, levelDb: peakDb, relDb: peakDb - (ref ?? peakDb), cents: 1200 * Math.log2(f / fn), present });
  }
  const odd = out.filter((p) => p.n % 2 === 1 && p.n > 1 && p.present), even = out.filter((p) => p.n % 2 === 0 && p.present);
  const mean = (l) => (l.length ? l.reduce((s, p) => s + p.relDb, 0) / l.length : null);
  const mo = mean(odd), me = mean(even);
  const pres = out.filter((p) => p.present && p.n > 1);
  return { partials: out, oddEvenDb: mo != null && me != null ? mo - me : null, stretchCents: pres.length ? pres.reduce((s, p) => s + p.cents, 0) / pres.length : null, window: Nw };
}

/** Spectre moyen (Welch) en dB. */
export function averageSpectrum(data, sr, { N = 8192, maxFrames = 160 } = {}) {
  const hop = N / 2, total = Math.max(1, Math.floor((data.length - N) / hop) + 1), stride = Math.max(1, Math.floor(total / maxFrames));
  const w = hann(N), re = new Float32Array(N), im = new Float32Array(N), pw = new Float64Array(N / 2);
  let used = 0;
  for (let f = 0; f < total; f += stride) {
    const o = f * hop; if (o + N > data.length && total > 1) break;
    for (let i = 0; i < N; i++) { re[i] = (data[o + i] || 0) * w[i]; im[i] = 0; }
    fft(re, im);
    for (let k = 0; k < N / 2; k++) pw[k] += re[k] * re[k] + im[k] * im[k];
    used++;
  }
  const out = new Float32Array(N / 2); const scale = (N / 4) ** 2;
  for (let k = 0; k < N / 2; k++) out[k] = 10 * Math.log10(Math.max(pw[k] / Math.max(1, used) / scale, 1e-18));
  return { db: out, binHz: sr / N, frames: used };
}

/** Pics persistants du spectre moyen, par rapport à une base glissante (médiane sur ±1/3 d'octave). */
export function resonances(data, sr, { max = 8, minProminenceDb = 8, f0 = null, fMin = 60, fMax = 12000 } = {}) {
  const { db: S, binHz } = averageSpectrum(data, sr);
  const PPO = 48, hiF = Math.min(fMax, sr / 2 - 100), n = Math.floor(Math.log2(hiF / fMin) * PPO);
  if (n < 20) return [];
  const grid = new Float32Array(n), freq = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const f0g = fMin * 2 ** (i / PPO), f1g = fMin * 2 ** ((i + 1) / PPO);
    const a = Math.max(1, Math.floor(f0g / binHz)), b = Math.max(a, Math.floor(f1g / binHz));
    let m = -Infinity; for (let k = a; k <= b; k++) if (S[k] > m) m = S[k];
    grid[i] = m; freq[i] = Math.sqrt(f0g * f1g);
  }
  const half = Math.round(PPO / 3), base = new Float32Array(n);
  for (let i = 0; i < n; i++) { const w = []; for (let k = Math.max(0, i - half); k <= Math.min(n - 1, i + half); k++) w.push(grid[k]); base[i] = percentile(w, 0.5); }
  const peaks = [];
  for (let i = 3; i < n - 3; i++) {
    let isMax = true; for (let k = i - 3; k <= i + 3; k++) if (grid[k] > grid[i]) { isMax = false; break; }
    const prom = grid[i] - base[i];
    if (isMax && prom >= minProminenceDb) peaks.push({ freq: freq[i], db: grid[i], prominenceDb: prom, harmonic: false });
  }
  if (f0) for (const p of peaks) { const r = p.freq / f0; if (r > 0.9 && Math.abs(1200 * Math.log2(p.freq / (Math.round(r) * f0))) < 50) p.harmonic = true; }
  peaks.sort((a, b) => b.prominenceDb - a.prominenceDb);
  const kept = [];
  for (const p of peaks) if (!kept.some((q) => Math.abs(Math.log2(q.freq / p.freq)) < 1 / 3)) kept.push(p);
  return kept.slice(0, max);
}

/** Platitude spectrale 100 Hz–8 kHz (0 = tonal, 1 = bruit blanc) et centroïde. */
export function noisiness(data, sr) {
  const { db: S, binHz } = averageSpectrum(data, sr, { N: 4096 });
  let ls = 0, as = 0, c = 0, num = 0;
  for (let k = Math.ceil(100 / binHz); k < Math.min(S.length, Math.floor(8000 / binHz)); k++) { const p = 10 ** (S[k] / 10); ls += Math.log(p + 1e-30); as += p; c++; num += k * binHz * p; }
  if (!c || as <= 0) return { flatness: null, centroid: null };
  return { flatness: Math.exp(ls / c) / (as / c), centroid: num / as };
}

// ---------- Spectrogramme (affichage) ----------
/** STFT à axe de fréquences logarithmique : { rows, frames, fps, db: Float32Array(frames*rows) } ; rangée 0 = grave. */
export function logSpectrogram(data, sr, { frame = 2048, rows = 192, fMin = 30, fMax = 18000, maxFrames = 1400 } = {}) {
  const hop = Math.max(256, Math.ceil(Math.max(1, data.length - frame) / maxFrames));
  const frames = Math.max(1, Math.floor((data.length - frame) / hop) + 1);
  const w = hann(frame), re = new Float32Array(frame), im = new Float32Array(frame), binHz = sr / frame, nb = frame / 2;
  const top = Math.min(fMax, sr / 2 - 50);
  const lo = new Int32Array(rows), hi = new Int32Array(rows);
  for (let r = 0; r < rows; r++) { lo[r] = Math.max(1, Math.floor((fMin * (top / fMin) ** (r / rows)) / binHz)); hi[r] = Math.min(nb - 1, Math.max(lo[r], Math.floor((fMin * (top / fMin) ** ((r + 1) / rows)) / binHz))); }
  const out = new Float32Array(frames * rows).fill(-120), scale = frame / 4;
  for (let f = 0; f < frames; f++) {
    const o = f * hop;
    for (let i = 0; i < frame; i++) { re[i] = (data[o + i] || 0) * w[i]; im[i] = 0; }
    fft(re, im);
    for (let r = 0; r < rows; r++) { let m = 0; for (let k = lo[r]; k <= hi[r]; k++) { const v = Math.hypot(re[k], im[k]); if (v > m) m = v; } out[f * rows + r] = db(m / scale); }
  }
  return { rows, frames, fps: sr / hop, db: out, hop, fMin, fMax: top };
}

// ---------- Analyse complète ----------
/** Tout ce que Forensics affiche, en une passe (hors spectrogramme). */
export function forensicAnalysis(data, sr) {
  const lv = levels(data);
  const nf = noiseFloor(data, sr);
  const tr = transients(data, sr);
  const f0 = fundamental(data, sr);
  const reliableF0 = f0.f0 && f0.confidence >= 0.6 ? f0.f0 : null;
  return {
    seconds: data.length / sr, sampleRate: sr, levels: lv, noise: nf, transients: tr,
    transientsPerSec: tr.length / Math.max(0.001, data.length / sr),
    f0, harmonics: reliableF0 ? partials(data, sr, reliableF0) : { partials: [], oddEvenDb: null, stretchCents: null },
    resonances: resonances(data, sr, { f0: reliableF0 }),
    noisiness: noisiness(data, sr),
  };
}

/** Mesures d'une sélection (zone) : niveaux, hauteur, centroïde, platitude, attaques. */
export function zoneStats(data, sr, t0, t1) {
  const a = Math.max(0, Math.floor(t0 * sr)), b = Math.min(data.length, Math.ceil(t1 * sr));
  const seg = data.subarray(a, b);
  if (seg.length < 256) return null;
  const lv = levels(seg);
  const f0 = seg.length >= 4096 ? yin(seg.length > 8192 ? seg.subarray(Math.floor((seg.length - 8192) / 2), Math.floor((seg.length - 8192) / 2) + 8192) : seg, sr) : { f0: null, confidence: 0 };
  const ns = seg.length >= 4096 ? noisiness(seg, sr) : { flatness: null, centroid: null };
  return { seconds: seg.length / sr, levels: lv, f0: f0.confidence >= 0.8 ? f0.f0 : null, f0Confidence: f0.confidence, centroid: ns.centroid, flatness: ns.flatness, transients: transients(seg, sr).length };
}

// ---------- Outils LIVE ----------
export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
/** Note la plus proche d'une fréquence : { midi, name (ex. E2), cents (−50…+50) }. */
export function noteFromFreq(f, a4 = 440) {
  if (!(f > 0)) return null;
  const m = 69 + 12 * Math.log2(f / a4), midi = Math.round(m);
  return { midi, name: NOTE_NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1), cents: (m - midi) * 100 };
}
/** Corde cible la plus proche (accordage = tableau de MIDI, grave → aigu) et écart en cents. */
export function nearestString(tuningMidis, f, a4 = 440) {
  if (!(f > 0)) return null;
  const m = 69 + 12 * Math.log2(f / a4);
  let best = 0; for (let i = 1; i < tuningMidis.length; i++) if (Math.abs(tuningMidis[i] - m) < Math.abs(tuningMidis[best] - m)) best = i;
  return { index: best, midi: tuningMidis[best], cents: (m - tuningMidis[best]) * 100 };
}

/** Détecteur d'attaques temps réel : alimenter avec le niveau RMS (linéaire) et l'instant (s) ; renvoie true quand une attaque est détectée. */
export class OnsetTracker {
  constructor({ refractory = 0.12, ratio = 2.2, minLevel = 0.01 } = {}) { this.ref = refractory; this.ratio = ratio; this.min = minLevel; this.avg = 0; this.last = -1; this.times = []; }
  push(rms, t) {
    let hit = false;
    if (rms > this.min && rms > this.avg * this.ratio && t - this.last > this.ref) { hit = true; this.last = t; this.times.push(t); if (this.times.length > 24) this.times.shift(); }
    this.avg += (rms - this.avg) * (rms > this.avg ? 0.25 : 0.08);
    return hit;
  }
  reset() { this.avg = 0; this.last = -1; this.times = []; }
}
/**
 * Tempo à partir d'instants d'attaques — seulement si les intervalles sont réguliers (≥ 5 intervalles concordants à ±6 %).
 * Sinon { bpm: null } : jamais de tempo inventé. La pulsation est repliée dans 60–200 BPM (une croche peut valoir le double de la noire).
 */
export function tempoFromOnsets(times) {
  const ts = times.slice(-17), ioi = [];
  for (let i = 1; i < ts.length; i++) { const d = ts[i] - ts[i - 1]; if (d >= 0.15 && d <= 2) ioi.push(d); }
  if (ioi.length < 5) return { bpm: null, confidence: 0, intervals: ioi.length };
  const med = percentile(ioi, 0.5), cl = ioi.filter((d) => Math.abs(d / med - 1) < 0.06);
  if (cl.length < 5 || cl.length / ioi.length < 0.6) return { bpm: null, confidence: cl.length / ioi.length, intervals: ioi.length };
  const mean = cl.reduce((s, d) => s + d, 0) / cl.length, sd = Math.sqrt(cl.reduce((s, d) => s + (d - mean) ** 2, 0) / cl.length);
  let bpm = 60 / mean; while (bpm < 60) bpm *= 2; while (bpm >= 200) bpm /= 2;
  return { bpm, confidence: Math.max(0, Math.min(1, (cl.length / ioi.length) * (1 - (sd / mean) * 8))), intervals: ioi.length };
}
/** Maintien de crête : monte tout de suite, redescend de `fall` dB/s après `hold` secondes. */
export function peakHold(prev, level, dt, { hold = 1.2, fall = 18 } = {}) {
  if (level >= prev.value) return { value: level, since: 0 };
  const since = prev.since + dt;
  return since < hold ? { value: prev.value, since } : { value: Math.max(level, prev.value - fall * dt), since };
}
