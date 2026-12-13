// Analyse approfondie d'une prise : notes dominantes, accords, variations de tempo, chiffrage, écart d'accordage.
// Rien de tout cela n'est certain : chaque résultat porte une confiance (0–1) et un libellé honnête ; l'interface
// permet de corriger à la main. Le signal visé : guitare saturée, souvent accordée bas, power chords, batterie rapide.
import { fft, hann, chroma, estimateTempo, onsetEnvelope } from './analysis.js';

export const PC_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** Notes dominantes : parts relatives du chromagramme (somme = 100 %). */
export function dominantNotes(ch, n = 4) {
  const total = ch.reduce((s, x) => s + x, 0);
  if (!total) return [];
  return Array.from(ch, (v, pc) => ({ pc, name: PC_NAMES[pc], share: v / total })).sort((a, b) => b.share - a.share).slice(0, n);
}

/** Confiance de tonalité : écart entre les deux meilleures pistes (corrélation de Pearson, 0 = indécidable). */
export function keyConfidence(top) {
  if (!top?.length) return 0;
  const gap = top.length > 1 ? top[0].score - top[1].score : top[0].score;
  return Math.max(0, Math.min(1, (top[0].score * 0.6 + gap * 4) * (top[0].score > 0.3 ? 1 : 0.4)));
}

/** Variation du tempo : BPM estimé par fenêtres de 8 s (pas de 4 s), ramené à l'octave du tempo global. */
export function tempoVariation(data, sr, globalBpm) {
  const win = Math.round(sr * 8), hop = Math.round(sr * 4);
  if (!globalBpm || data.length < win * 1.5) return { windows: [], spread: null, confidence: 0, note: 'Prise trop courte pour mesurer une variation (il faut au moins 12 s).' };
  const bpms = [];
  for (let o = 0; o + win <= data.length; o += hop) {
    const t = estimateTempo(data.subarray(o, o + win), sr);
    if (!t.bpm || t.confidence < 0.04) continue;
    let b = t.bpm;
    while (b > globalBpm * 1.41) b /= 2;
    while (b < globalBpm / 1.41) b *= 2;
    bpms.push({ at: o / sr, bpm: Math.round(b * 10) / 10 });
  }
  if (bpms.length < 2) return { windows: bpms, spread: null, confidence: 0, note: 'Tempo instable ou peu marqué : variation non mesurable.' };
  const vals = bpms.map((x) => x.bpm);
  const min = Math.min(...vals), max = Math.max(...vals), mean = vals.reduce((s, x) => s + x, 0) / vals.length;
  const sd = Math.sqrt(vals.reduce((s, x) => s + (x - mean) ** 2, 0) / vals.length);
  return { windows: bpms, min, max, mean: Math.round(mean * 10) / 10, sd: Math.round(sd * 10) / 10, spread: Math.round(((max - min) / mean) * 1000) / 10, confidence: Math.min(1, bpms.length / 6), note: null };
}

/**
 * Chiffrage probable : on aligne une grille sur le tempo, on mesure la force moyenne des attaques par position dans des
 * groupes de 2, 3, 4, 5, 6, 7 temps et on garde le groupement dont le premier temps ressort le plus. C'est un indice,
 * jamais une certitude (un 4/4 ralenti, un 6/8, un 12/8 se confondent facilement).
 */
export function timeSignature(data, sr, bpm) {
  const oe = onsetEnvelope(data, sr);
  if (!oe || !bpm) return { guess: null, confidence: 0, candidates: [] };
  const { cleaned, fps, nFrames } = oe;
  const beat = (fps * 60) / bpm;
  if (nFrames < beat * 12) return { guess: null, confidence: 0, candidates: [] };
  // phase de la grille : celle qui maximise l'énergie d'attaque sous les temps
  let bestPh = 0, bestE = -1;
  const steps = Math.max(8, Math.round(beat));
  for (let k = 0; k < steps; k++) {
    const ph = (k / steps) * beat;
    let e = 0;
    for (let t = ph; t < nFrames - 1; t += beat) e += cleaned[Math.round(t)];
    if (e > bestE) { bestE = e; bestPh = ph; }
  }
  const strengths = [];
  for (let t = bestPh; t < nFrames - 2; t += beat) { const i = Math.round(t); strengths.push(Math.max(cleaned[i], cleaned[i + 1] || 0, cleaned[i - 1] || 0)); }
  if (strengths.length < 12) return { guess: null, confidence: 0, candidates: [] };
  const cands = [];
  for (const n of [2, 3, 4, 5, 6, 7]) {
    const mean = new Float64Array(n), cnt = new Float64Array(n);
    strengths.forEach((v, i) => { mean[i % n] += v; cnt[i % n]++; });
    for (let i = 0; i < n; i++) mean[i] /= cnt[i] || 1;
    // meilleure origine : le temps le plus fort du groupe doit se détacher de la moyenne des autres
    let bi = 0; for (let i = 1; i < n; i++) if (mean[i] > mean[bi]) bi = i;
    const others = (mean.reduce((s, x) => s + x, 0) - mean[bi]) / (n - 1) || 1e-9;
    const contrast = mean[bi] / others - 1;
    // pénalise les groupes qui sont des multiples d'un groupe plus court (4 = 2×2, 6 = 2×3) si le contraste n'est pas net
    cands.push({ beats: n, contrast, score: contrast / (1 + 0.15 * Math.abs(n - 4)) });
  }
  cands.sort((a, b) => b.score - a.score);
  const top = cands[0], second = cands[1];
  const confidence = Math.max(0, Math.min(1, (top.score - (second?.score ?? 0)) / Math.max(0.25, top.score) * Math.min(1, top.contrast * 1.5)));
  const label = (n) => `${n}/4`;
  return { guess: confidence >= 0.2 ? label(top.beats) : null, beats: top.beats, confidence, candidates: cands.slice(0, 3).map((c) => ({ sig: label(c.beats), contrast: Math.round(c.contrast * 100) / 100 })) };
}

// ---------- accords ----------
const TEMPLATES = [
  { id: '5', name: '5', ints: [0, 7], w: [1, 0.9] },
  { id: '', name: '', ints: [0, 4, 7], w: [1, 0.8, 0.9] },
  { id: 'm', name: 'm', ints: [0, 3, 7], w: [1, 0.8, 0.9] },
  { id: '7', name: '7', ints: [0, 4, 7, 10], w: [1, 0.7, 0.8, 0.6] },
  { id: 'm7', name: 'm7', ints: [0, 3, 7, 10], w: [1, 0.7, 0.8, 0.6] },
  { id: 'sus4', name: 'sus4', ints: [0, 5, 7], w: [1, 0.7, 0.8] },
  { id: 'dim', name: 'dim', ints: [0, 3, 6], w: [1, 0.8, 0.8] },
  { id: 'b5', name: '(b5)', ints: [0, 6], w: [1, 0.9] },
];
function tplVec(root, t) { const v = new Float64Array(12); t.ints.forEach((iv, i) => { v[(root + iv) % 12] = t.w[i]; }); return v; }
const cos = (a, b) => { let n = 0, da = 0, db = 0; for (let i = 0; i < 12; i++) { n += a[i] * b[i]; da += a[i] * a[i]; db += b[i] * b[i]; } return da && db ? n / Math.sqrt(da * db) : 0; };
/** Retire des classes de hauteur la part expliquée par les harmoniques 3, 5 et 7 d'une autre : sans cela un power chord La5 se lit « La7 » ou « Mi sus4 ». */
export function suppressHarmonics(ch, k = 0.4) {
  const out = new Float64Array(12);
  // 3e harmonique = fondamentale + 7 demi-tons, 5e = + 4, 7e = + 10 (modulo l'octave)
  for (let pc = 0; pc < 12; pc++) out[pc] = Math.max(0, ch[pc] - k * ch[(pc + 5) % 12] - 0.75 * k * ch[(pc + 8) % 12] - 0.5 * k * ch[(pc + 2) % 12]);
  return out;
}

/**
 * Meilleur accord pour un chromagramme : [{name, score}] triés. `bass` (chromagramme 55–140 Hz) pèse sur la fondamentale :
 * à la guitare saturée, la note la plus grave est presque toujours la fondamentale de l'accord. Power chords légèrement favorisés.
 */
export function matchChord(ch, bass = null) {
  const clean = suppressHarmonics(ch);
  const total = clean.reduce((s, x) => s + x, 0);
  if (!total) return [];
  const norm = Float64Array.from(clean, (v) => v / total);
  const bTotal = bass ? Array.from(bass).reduce((s, x) => s + x, 0) : 0;
  const out = [];
  for (let r = 0; r < 12; r++) for (const t of TEMPLATES) {
    const bias = t.id === '5' ? 0.03 : t.ints.length === 3 ? 0.0 : -0.01 * (t.ints.length - 3);
    const bassW = bTotal ? 0.35 * (bass[r] / bTotal) : 0;
    out.push({ root: r, kind: t.id, name: `${PC_NAMES[r]}${t.name}`, score: cos(norm, tplVec(r, t)) + bias + bassW });
  }
  out.sort((a, b) => b.score - a.score);
  // Guitare saturée : sans tierce nette, c'est un power chord (les harmoniques créent de fausses septièmes / quartes).
  const top = out[0], r = top.root;
  const third = Math.max(norm[(r + 3) % 12], norm[(r + 4) % 12]) / (norm[r] || 1e-9);
  if (top.kind !== '5' && third < 0.35) {
    const pc5 = out.find((x) => x.root === r && x.kind === '5');
    pc5.score = top.score + 0.001;
    out.sort((a, b) => b.score - a.score);
  }
  return out;
}

/** Suite d'accords : segments de durée ~ 2 temps (0,8–3 s), accords identiques fusionnés. Confiance = écart avec le second choix. */
export function chordTrack(data, sr, bpm) {
  const segSec = Math.max(0.8, Math.min(3, bpm ? (120 / bpm) : 1.5));
  const seg = Math.max(Math.round(sr * segSec), 32768 + 64); // le chromagramme a besoin d'au moins une fenêtre complète
  if (data.length < seg) return { chords: [], confidence: 0, segmentSeconds: segSec };
  const raw = [];
  for (let o = 0; o + seg <= data.length && raw.length < 160; o += seg) {
    const slice = data.subarray(o, o + seg);
    let e = 0; for (let i = 0; i < slice.length; i += 16) e += slice[i] * slice[i];
    const rms = Math.sqrt((e * 16) / slice.length);
    if (rms < 0.004) { raw.push({ t0: o / sr, t1: (o + seg) / sr, name: null, score: 0, margin: 0 }); continue; }
    const ch = chroma(slice, sr, { frame: 32768, maxFrames: 3, fLo: 60, fHi: 900 });
    const bass = chroma(slice, sr, { frame: 32768, maxFrames: 3, fLo: 55, fHi: 140 });
    const m = matchChord(ch, bass);
    raw.push({ t0: o / sr, t1: (o + seg) / sr, name: m[0]?.name ?? null, score: m[0]?.score ?? 0, margin: (m[0]?.score ?? 0) - (m[1]?.score ?? 0) });
  }
  const merged = [];
  for (const r of raw) {
    const last = merged[merged.length - 1];
    if (last && last.name === r.name) { last.t1 = r.t1; last.score = Math.max(last.score, r.score); last.margin = Math.min(last.margin, r.margin); last.n++; }
    else merged.push({ ...r, n: 1 });
  }
  const named = merged.filter((c) => c.name);
  const conf = named.length ? named.reduce((s, c) => s + Math.min(1, c.score) * (c.score > 0.8 ? 1 : 0.5), 0) / named.length : 0;
  return { chords: merged, confidence: Math.max(0, Math.min(1, conf)), segmentSeconds: seg / sr };
}

// ---------- accordage ----------
/**
 * Écart de la prise par rapport au diapason La = 440 Hz, en cents (moyenne circulaire des écarts des pics spectraux à la
 * grille tempérée, pondérée par l'amplitude). La confiance est la longueur résultante R : proche de 1 = tous les pics
 * s'accordent sur le même écart. Fiable pour une guitare seule, peu fiable avec saturation lourde, batterie ou bruit.
 */
export function tuningOffset(data, sr, { frame = 32768, maxFrames = 24, fLo = 70, fHi = 1100 } = {}) {
  const N = frame;
  const total = Math.floor(data.length / N);
  if (total < 1) return { cents: null, confidence: 0, reliable: false, peaks: 0 };
  const stride = Math.max(1, Math.floor(total / maxFrames));
  const w = hann(N);
  const re = new Float32Array(N), im = new Float32Array(N), mag = new Float32Array(N / 2);
  let sx = 0, sy = 0, sw = 0, peaks = 0;
  for (let f = 0; f < total; f += stride) {
    const off = f * N;
    for (let i = 0; i < N; i++) { re[i] = (data[off + i] || 0) * w[i]; im[i] = 0; }
    fft(re, im);
    let maxMag = 0;
    for (let k = 1; k < N / 2; k++) { mag[k] = Math.hypot(re[k], im[k]); if (mag[k] > maxMag) maxMag = mag[k]; }
    if (!maxMag) continue;
    const lo = Math.max(2, Math.floor((fLo * N) / sr)), hi = Math.min(N / 2 - 2, Math.ceil((fHi * N) / sr));
    for (let k = lo; k <= hi; k++) {
      const m = mag[k];
      if (m < maxMag * 0.12 || m < mag[k - 1] || m <= mag[k + 1]) continue;
      const a = Math.log(mag[k - 1] + 1e-12), b = Math.log(m + 1e-12), c = Math.log(mag[k + 1] + 1e-12);
      const d = a - 2 * b + c;
      const delta = d !== 0 ? (0.5 * (a - c)) / d : 0;
      const hz = ((k + Math.max(-0.5, Math.min(0.5, delta))) * sr) / N;
      const midi = 69 + 12 * Math.log2(hz / 440);
      const dev = (midi - Math.round(midi)) * 100; // −50…+50 cents
      const ang = (dev / 100) * 2 * Math.PI;
      const wt = m / maxMag;
      sx += Math.cos(ang) * wt; sy += Math.sin(ang) * wt; sw += wt; peaks++;
    }
  }
  if (!sw || peaks < 6) return { cents: null, confidence: 0, reliable: false, peaks };
  const R = Math.hypot(sx, sy) / sw;
  const cents = (Math.atan2(sy, sx) / (2 * Math.PI)) * 100;
  return { cents: Math.round(cents * 10) / 10, confidence: Math.max(0, Math.min(1, R)), reliable: R >= 0.6 && peaks >= 20, peaks };
}

/** Analyse approfondie : tout ce qui précède, avec libellés de confiance. */
export function deepAnalyze(data, sr, base) {
  const bpm = base?.tempo?.bpm || null;
  const dom = dominantNotes(base.key.chroma);
  return {
    dominant: dom,
    keyConfidence: keyConfidence(base.key.top),
    tempoVariation: tempoVariation(data, sr, bpm),
    timeSig: timeSignature(data, sr, bpm),
    chords: chordTrack(data, sr, bpm),
    tuning: tuningOffset(data, sr),
  };
}

export const confidenceLabel = (c) => (c >= 0.7 ? 'ÉLEVÉE' : c >= 0.4 ? 'MOYENNE' : c > 0 ? 'FAIBLE' : 'AUCUNE');
