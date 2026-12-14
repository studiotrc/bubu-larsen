// JOUE, J'ÉCRIS : transcription d'une prise de guitare en tablature (module PUR, Node et navigateur).
// Ce qui est fiable, et donc seul promis : notes jouées une à une, et accords de quinte (fondamentale + quinte, avec ou sans
// octave) dont la fondamentale est sur la corde grave, cases 0 à 11. Clair ou saturé. Les accords plus riches, les notes qui
// se chevauchent (arpèges qu'on laisse sonner) et les accords tout en haut du manche ne sont pas reconnus de façon sûre :
// ils sortent marqués « ? » pour être vérifiés.
// Méthode : attaques (montée d'énergie sur la bande guitare) → hauteur de chaque note (YIN à 11 kHz) → un accord de quinte
// se reconnaît à sa « période commune » une octave sous la fondamentale, plus grave que la corde la plus grave → placement
// sur le manche → calage sur la grille du métronome (le retard de l'interface est estimé et retiré) → tablature.
import { createTab, FORMAT, validateTab, mid, TPQ } from './model.js';
import { tuningMidis, tuningById, noteName, mod12 } from '../audio/theory.js';
import { biquad } from '../audio/guitarRig.js';
import { yin } from '../audio/forensics.js';
import { fft, hann } from '../audio/analysis.js';

const BAR = 4 * TPQ, STEP = TPQ / 4; // grille : double croche

function downsample(data, sr, target = 11025) {
  const k = Math.max(1, Math.round(sr / target));
  if (k === 1) return { x: Float32Array.from(data), sr };
  const y = Float32Array.from(data);
  const fc = (sr / k) * 0.42;
  biquad(y, sr, 'lp', fc, { q: 0.54 }); biquad(y, sr, 'lp', fc, { q: 1.31 });
  const out = new Float32Array(Math.floor(y.length / k));
  for (let i = 0; i < out.length; i++) out[i] = y[i * k];
  return { x: out, sr: sr / k };
}
const db = (v) => 10 * Math.log10(v + 1e-12);
const f2m = (f, a4) => 69 + 12 * Math.log2(f / a4);

/** Spectre d'amplitude (fenêtre de Hann) d'un extrait commençant à `start`. */
function magSpectrum(x, start, n) {
  const re = new Float32Array(n), im = new Float32Array(n), w = hann(n);
  for (let i = 0; i < n; i++) re[i] = (x[start + i] || 0) * w[i];
  fft(re, im);
  const m = new Float32Array(n / 2);
  for (let i = 0; i < n / 2; i++) m[i] = Math.hypot(re[i], im[i]);
  return m;
}

/**
 * Attaques, sur le signal à pleine résolution. Deux indices, chacun avec son propre seuil robuste (médiane + écart absolu médian) :
 * - BRILLANCE : le médiator qui frappe les cordes fait jaillir les aigus pendant quelques millisecondes, même
 *   quand la saturation tasse le volume, et la corde regrattée s'étouffe un instant juste avant. Mesuré par la montée d'énergie
 *   entre 4 et 11 kHz sur ~25 ms. Le clic du métronome de BUBU
 *   (1 kHz, sans harmoniques) n'y touche pas.
 * - PHASE (« domaine complexe », Bello 2004) dans le grave-médium : quand on regratte le même accord vite, la vibration repart
 *   de zéro et la phase ne suit plus la prédiction.
 * Le vibrato fait onduler l'un et l'autre, mais bien moins fort qu'une vraie attaque.
 */
export function detectOnsets(x, sr, { minGap = 0.07, k = 6 } = {}) {
  const n = sr >= 32000 ? 1024 : 512, hop = n / 4;
  const kl0 = Math.floor((60 * n) / sr), kl1 = Math.ceil((1300 * n) / sr);
  const kh0 = Math.floor((4000 * n) / sr), kh1 = Math.min(n / 2 - 1, Math.ceil((Math.min(11000, sr * 0.45) * n) / sr));
  const frames = Math.max(0, Math.floor((x.length - n) / hop));
  const hf = new Float64Array(frames), cd = new Float64Array(frames), energy = new Float64Array(frames);
  const w = hann(n), re = new Float32Array(n), im = new Float32Array(n);
  let pm = null, pp = null, ppp = null;
  for (let f = 0; f < frames; f++) {
    re.fill(0); im.fill(0);
    for (let i = 0; i < n; i++) re[i] = (x[f * hop + i] || 0) * w[i];
    fft(re, im);
    let eh = 0, el = 0;
    for (let q = kh0; q < kh1; q++) eh += re[q] * re[q] + im[q] * im[q];
    const K = kl1 - kl0, mag = new Float32Array(K), ph = new Float32Array(K);
    for (let q = kl0; q < kl1; q++) { const a2 = re[q] * re[q] + im[q] * im[q]; el += a2; mag[q - kl0] = Math.sqrt(a2); ph[q - kl0] = Math.atan2(im[q], re[q]); }
    hf[f] = db(eh); energy[f] = db(el + eh);
    if (pm && pp) {
      let sc = 0;
      for (let q = 0; q < K; q++) {
        if (mag[q] < pm[q] * 0.8) continue;
        const phi = 2 * pp[q] - ppp[q];
        sc += Math.hypot(mag[q] * Math.cos(ph[q]) - pm[q] * Math.cos(phi), mag[q] * Math.sin(ph[q]) - pm[q] * Math.sin(phi));
      }
      cd[f] = sc;
    }
    ppp = pp ?? ph; pp = ph; pm = mag;
  }
  // indice BRILLANCE : montée (dB) par rapport au creux des ~25 ms précédentes
  const back = Math.max(2, Math.round((0.025 * sr) / hop));
  const rise = new Float64Array(frames);
  for (let f = back; f < frames - 1; f++) { let lo = Infinity; for (let j = f - back; j < f; j++) lo = Math.min(lo, hf[j]); rise[f] = Math.max(hf[f], hf[f + 1]) - lo; }
  // indice PHASE en relatif : rapport à la médiane des trames jouées (les attaques sont rares parmi elles)
  let eMax = -200; for (let f = 0; f < frames; f++) eMax = Math.max(eMax, energy[f]);
  const played = []; for (let f = 0; f < frames; f++) if (energy[f] > eMax - 40) played.push(cd[f]);
  played.sort((p2, q2) => p2 - q2);
  const cdMed = played[played.length >> 1] || 1;
  const cdr = new Float64Array(frames);
  for (let f = 0; f < frames; f++) cdr[f] = cd[f] / cdMed;
  const robust = (a, kk) => { const v = [...a].sort((p, q) => p - q), med = v[v.length >> 1] ?? 0; const dev = [...a].map((x2) => Math.abs(x2 - med)).sort((p, q) => p - q); const mad = dev[dev.length >> 1] ?? 0; return med + kk * Math.max(mad, 1e-6); };
  const sortedE = [...energy].sort((a2, b2) => a2 - b2), floor = sortedE[Math.floor(sortedE.length * 0.02)] ?? -120;
  const gate = floor + 12;
  const thrH = Math.max(4.5, robust(rise, k)), thrC = Math.max(2.5, robust(cdr, k));
  const cands = [];
  for (let f = 1; f < frames - 1; f++) {
    if (energy[Math.min(frames - 1, f + 2)] < gate) continue;
    const isH = rise[f] >= thrH && rise[f] >= rise[f - 1] && rise[f] >= rise[f + 1];
    const isC = cdr[f] >= thrC && cdr[f] >= cdr[f - 1] && cdr[f] >= cdr[f + 1];
    if (isH || isC) cands.push({ f, bright: isH, strength: (isH ? rise[f] / thrH : 0) + (isC ? cdr[f] / thrC : 0) });
  }
  // creux juste avant l'attaque (dB) : regratter une corde qui sonne l'étouffe un instant ; un vibrato ne creuse rien
  for (const c of cands) {
    let a = -999, b = 999;
    for (let j = c.f - 12; j <= c.f - 7; j++) a = Math.max(a, energy[j] ?? -999);
    for (let j = c.f - 6; j <= c.f - 1; j++) b = Math.min(b, energy[j] ?? 999);
    c.dip = Math.max(0, a - b);
  }
  const out = [];
  let last = -Infinity;
  for (const c of cands) {
    const t = Math.max(0, (c.f * hop + n / 2) / sr - 0.006);
    const o = { t, f: c.f, bright: c.bright, strength: c.strength, dip: c.dip };
    if (t - last >= minGap) { out.push(o); last = t; }
    else if (c.strength > out[out.length - 1].strength) { out[out.length - 1] = o; last = t; }
  }
  return { onsets: out, energy, hop, gate };
}

/** Part d'énergie aux demi-harmoniques (1,5 f, 2,5 f…) : nulle pour une note seule, forte quand une quinte sonne avec. */
function fifthEvidence(m, sr, n, f) {
  const at = (fr) => { const k = (fr * n) / sr, k0 = Math.max(1, Math.floor(k - 1)), k1 = Math.min(m.length - 1, Math.ceil(k + 1)); let v = 0; for (let i = k0; i <= k1; i++) v = Math.max(v, m[i]); return v; };
  let half = 0, whole = 0;
  for (let k = 1; k <= 5; k++) { whole += at(k * f); half += at((k + 0.5) * f); }
  return whole > 0 ? half / whole : 0;
}

/** Hauteur d'un segment. Renvoie { kind: 'note'|'chord', midi (fondamentale, non arrondie), conf }. */
function segmentPitch(x, sr, t0, t1, lowest, { a4 = 440 } = {}) {
  const start = Math.floor((t0 + 0.03) * sr), maxLen = Math.floor(0.19 * sr);
  const len = Math.min(maxLen, Math.floor((t1 - t0 - 0.03) * sr));
  if (len < Math.floor(0.05 * sr)) return null;
  const r = yin(x.subarray(start, start + len), sr, { fMin: 26, fMax: 1400, threshold: 0.3 });
  if (!r.f0) return null;
  let m = f2m(r.f0, a4);
  // période commune une octave sous la fondamentale, plus grave que la corde la plus grave : accord de quinte
  if (m < lowest - 0.6) { if (m + 12 < lowest - 0.6) return null; return { kind: 'chord', midi: m + 12, conf: r.confidence }; }
  // sinon : note seule, ou accord dont la quinte n'a pas fixé la période → on cherche l'énergie de la quinte
  const n = 2048, spec = magSpectrum(x, start, n);
  const ev = fifthEvidence(spec, sr, n, (a4 * 2 ** ((m - 69) / 12)));
  if (ev > 0.35 && m <= lowest + 11.5) return { kind: 'chord', midi: m, conf: r.confidence };
  return { kind: 'note', midi: m, conf: r.confidence };
}

/**
 * Hauteur de la NOUVELLE note quand d'autres cordes sonnent encore (arpège qu'on laisse sonner) : on compare le spectre juste
 * après l'attaque à celui d'avant, et on cherche la série d'harmoniques qui vient d'apparaître (somme d'harmoniques pondérée).
 */
function addedPitch(x, sr, t0, lowest, a4 = 440) {
  const n = 2048, after = Math.floor((t0 + 0.03) * sr), before = Math.floor((t0 - 0.01) * sr) - n;
  if (before < 0 || after + n > x.length) return null;
  const A = magSpectrum(x, after, n), B = magSpectrum(x, before, n);
  const D = new Float32Array(A.length);
  let tot = 0;
  for (let k = 0; k < A.length; k++) { D[k] = Math.max(0, A[k] - 1.2 * B[k]); tot += D[k]; }
  if (tot <= 0) return null;
  const at = (fr) => { const k = (fr * n) / sr; if (k >= D.length - 2) return 0; const k0 = Math.max(1, Math.floor(k * 0.985)), k1 = Math.min(D.length - 1, Math.ceil(k * 1.015)); let v = 0; for (let i = k0; i <= k1; i++) v = Math.max(v, D[i]); return v; };
  let best = null, second = 0;
  for (let m = lowest; m <= lowest + 40; m++) {
    const f = a4 * 2 ** ((m - 69) / 12);
    let sc = 0; for (let h = 1; h <= 8; h++) sc += at(h * f) / Math.sqrt(h);
    sc -= 0.5 * at(f / 2);                        // une sous-harmonique forte trahit une note plus grave
    if (!best || sc > best.sc) { if (best) second = Math.max(second, best.sc); best = { m, sc }; } else second = Math.max(second, sc);
  }
  return best && best.sc > 0 ? { midi: best.m, salience: second > 0 ? best.sc / second : 9 } : null;
}

/** Écart d'accordage global (en demi-tons) : médiane des écarts au demi-ton le plus proche. */
function tuningDrift(list) {
  const d = list.map((p) => p.midi - Math.round(p.midi)).sort((a, b) => a - b);
  return d.length ? d[Math.floor(d.length / 2)] : 0;
}

/**
 * data : prise mono (Float32Array), sr : fréquence.
 * opts : { tuning, tempo, bars, gridStart (s, début attendu de la mesure 1 dans la prise), title }
 * → { tab, notes, offset (s : retard estimé), drift (demi-tons), unsure (nombre de notes à vérifier) }
 */
export function transcribe(data, srIn, { tuning = 'standard', tempo = 120, bars = 4, gridStart = 0, title = 'PRISE' } = {}) {
  const tm = tuningMidis(tuning), lowest = tm[0];
  const { x, sr } = downsample(data, srIn);
  const { onsets, energy, hop, gate } = detectOnsets(data, srIn);
  const fr = (t) => Math.round((t * srIn) / hop);           // indice de trame de l'enveloppe pour un instant t
  const beat = 60 / tempo, step = beat / 4, total = bars * BAR;

  // hauteur + fin de chaque note (l'énergie retombe de 24 dB sous son pic, ou sous le seuil)
  const raw = [];
  onsets.forEach((o, k) => {
    const tNext = k + 1 < onsets.length ? onsets[k + 1].t : x.length / sr;
    let p = segmentPitch(x, sr, o.t, tNext, lowest);
    // d'autres cordes sonnent encore ? la note qui vient d'apparaître l'emporte sur la période commune
    const fb = Math.max(0, o.f - 3);
    if (energy[fb] > gate + 6) {
      const ad = addedPitch(x, sr, o.t, lowest);
      if (ad && ad.salience > 1.25 && (!p || (p.kind === 'note' && Math.abs(p.midi - ad.midi) > 0.6))) p = { kind: 'note', midi: ad.midi, conf: Math.min(0.9, 0.4 + 0.2 * ad.salience) };
    }
    if (!p) return;
    let end = tNext;
    const i0 = o.f, i1 = Math.min(energy.length, fr(tNext));
    let peak = -Infinity; for (let i = i0; i < Math.min(i1, i0 + 12); i++) peak = Math.max(peak, energy[i]);
    for (let i = i0 + 4; i < i1; i++) if (energy[i] < Math.max(gate, peak - 24)) { end = (i * hop) / srIn + 0.02; break; }
    // même hauteur que la note qui sonne encore, sans éclat de médiator ni creux avant : c'est la note qui ondule (vibrato, battements de la fuzz), pas une nouvelle attaque
    const prev = raw[raw.length - 1];
    if ((!o.bright || (o.strength < 2.5 && o.dip < 1)) && prev && prev.end > o.t - 0.03 && prev.kind === p.kind && Math.abs(prev.midi - p.midi) < 0.6) { prev.end = Math.max(prev.end, end); return; }
    raw.push({ t: o.t, end, ...p });
  });
  const drift = tuningDrift(raw);
  raw.forEach((p) => { p.midi = Math.round(p.midi - drift); });

  // calage sur la grille : retard global estimé (latence de l'interface) en maximisant l'alignement sur les croches
  // le retard est presque toujours positif (la prise arrive après le clic) et petit : on le cherche entre −60 ms et +200 ms,
  // jamais au-delà d'une demi-croche, sinon tout le riff se décale d'une croche
  let offset = 0, best = -Infinity;
  const lim = Math.min(0.2, beat / 4);
  for (let d = -Math.min(0.06, beat / 8); d <= lim + 1e-9; d += 0.001) {
    let s = 0;
    for (const p of raw) s += Math.cos((2 * Math.PI * (p.t - gridStart - d)) / (beat / 2));
    s -= raw.length * 0.4 * Math.abs(d) / lim;
    if (s > best + 1e-9) { best = s; offset = d; }
  }
  const toTick = (t) => Math.round((t - gridStart - offset) / step) * STEP;

  // trémolo : la même hauteur ré-attaquée plus vite que 120 ms, ou en doubles-croches au moins 4 fois de suite,
  // devient une seule note « tr » (BUBU la rejoue en doubles-croches : même son, TAB plus lisible)
  const runs = [];
  for (const p of raw) {
    const prev = runs[runs.length - 1];
    const gap = prev ? p.t - prev.lastT : Infinity;
    // une attaque manquée au milieu d'un trémolo ne doit pas le couper : on tolère un trou d'une double-croche
    if (prev && prev.kind === p.kind && prev.midi === p.midi && gap < Math.max(0.12, step * 2.3)) { prev.end = p.end; prev.lastT = p.t; prev.list.push(p); prev.gaps.push(gap); continue; }
    runs.push({ ...p, lastT: p.t, list: [p], gaps: [] });
  }
  const merged = [];
  for (const r of runs) {
    const fast = r.gaps.filter((g) => g < Math.max(0.12, step * 1.4)).length;
    if (r.gaps.some((g) => g < 0.12) || (r.list.length >= 4 && fast * 2 >= r.gaps.length)) merged.push({ ...r, trem: true, conf: Math.min(...r.list.map((q) => q.conf)) });
    else for (const q of r.list) merged.push({ ...q, trem: false });
  }

  // placement sur le manche : fondamentale d'accord sur la corde grave (sinon la suivante) ; note seule au plus près de la main
  let hand = 0;
  const place = (p) => {
    if (p.kind === 'chord') {
      for (let s = 0; s < Math.min(2, tm.length - 1); s++) {
        const f = p.midi - tm[s];
        if (f < 0 || f > 11) continue;
        const notes = [{ s, f }];
        const f5 = p.midi + 7 - tm[s + 1]; if (f5 >= 0 && f5 <= 15) notes.push({ s: s + 1, f: f5 });
        if (s + 2 < tm.length) { const f8 = p.midi + 12 - tm[s + 2]; if (f8 >= 0 && f8 <= 15 && Math.abs(f8 - f) <= 4) notes.push({ s: s + 2, f: f8 }); }
        hand = f; return notes;
      }
      return null;
    }
    let bestS = null;
    for (let s = 0; s < tm.length; s++) {
      const f = p.midi - tm[s];
      if (f < 0 || f > 15) continue;
      const cost = (f === 0 ? -0.5 : 0) + Math.abs(f - hand) + s * 0.05;
      if (!bestS || cost < bestS.cost) bestS = { s, f, cost };
    }
    if (!bestS) return null;
    if (bestS.f > 0) hand = bestS.f;
    return [{ s: bestS.s, f: bestS.f }];
  };

  const events = [];
  for (const p of merged) {
    const notes = place(p);
    if (!notes) continue;
    const t0 = toTick(p.t);
    if (t0 < -STEP || t0 >= total) continue;
    const unsure = p.conf < 0.6;
    events.push({ t0: Math.max(0, t0), t1: Math.max(Math.max(0, t0) + STEP, Math.min(total, toTick(p.end))), notes: notes.map((n) => (p.trem ? { ...n, trem: true } : n)), unsure, kind: p.kind, midi: p.midi });
  }
  // un seul évènement par case de grille : on garde le premier
  const uniq = events.filter((e, i) => i === 0 || e.t0 !== events[i - 1].t0);
  uniq.forEach((e, i) => { const nx = uniq[i + 1]; if (nx && e.t1 > nx.t0) e.t1 = nx.t0; });

  // construction des mesures (silences entre les notes, liaisons par-dessus les barres de mesure)
  const tm2 = tuningMidis(tuning);
  const flat = [1, 3, 5, 8, 10].includes(mod12(lowest));
  const tab = createTab({ title, tuning: tm2, tuningName: tuningById(tuning).label, tempo, measures: 0 });
  tab.format = FORMAT;
  const beatsOf = Array.from({ length: bars }, () => []);
  const pushSpan = (from, to, notes, extra) => {
    let a = from;
    let first = true;
    while (a < to) {
      const m = Math.floor(a / BAR), b = Math.min(to, (m + 1) * BAR);
      beatsOf[m].push({ at: a - m * BAR, dur: b - a, notes: notes ? notes.map((n) => (first ? { ...n } : { ...n, tie: true })) : null, extra: first ? extra : {} });
      a = b; first = false;
    }
  };
  let cursor = 0;
  for (const e of uniq) {
    if (e.t0 > cursor) pushSpan(cursor, e.t0, null, {});
    const extra = {};
    if (e.kind === 'chord') extra.chord = noteName(mod12(e.midi), flat) + '5';
    if (e.unsure) extra.text = '?';
    pushSpan(e.t0, e.t1, e.notes, extra);
    cursor = e.t1;
  }
  if (cursor < total) pushSpan(cursor, total, null, {});
  for (let m = 0; m < bars; m++) {
    const beats = beatsOf[m].map((b) => (b.notes ? { dur: b.dur, notes: b.notes, ...b.extra } : { dur: b.dur, rest: true, notes: [] }));
    tab.measures.push({ id: mid(), beats: beats.length ? beats : [{ dur: BAR, rest: true, notes: [] }] });
  }
  splitOddDurations(tab);
  const bad = validateTab(tab);
  if (bad && bad.length) throw new Error('Transcription invalide : ' + bad.map((x2) => x2.msg).join(' ; '));
  return { tab, notes: uniq.map((e) => ({ tick: e.t0, end: e.t1, kind: e.kind, midi: e.midi, notes: e.notes, unsure: e.unsure })), offset, drift, unsure: uniq.filter((e) => e.unsure).length };
}

// Une durée doit s'écrire avec une figure de solfège : on découpe le reste en figures liées (ronde → double croche, pointées comprises).
const FIGS = [192, 144, 96, 72, 48, 36, 24, 18, 12];
function splitOddDurations(tab) {
  for (const m of tab.measures) {
    const out = [];
    for (const b of m.beats) {
      let left = b.dur, first = true;
      while (left > 0) {
        const d = FIGS.find((f) => f <= left) || left;
        out.push(first ? { ...b, dur: d } : { ...b, dur: d, chord: undefined, text: undefined, notes: b.rest ? [] : b.notes.map((n) => ({ ...n, tie: true })) });
        left -= d; first = false;
      }
    }
    m.beats = out.map((b) => { const c = { ...b }; if (c.chord === undefined) delete c.chord; if (c.text === undefined) delete c.text; return c; });
  }
}
export { TPQ };
