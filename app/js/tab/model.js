// Modèle de tablature de BUBU LARSEN — module PUR (aucun DOM, aucune dépendance) : utilisable dans Node et le navigateur.
//
// CONTRAT DE DONNÉES (v1) — tout le logiciel (éditeur, lecteur, générateurs, exports) s'appuie sur ce format.
//
// Tab = {
//   format: 'underground-tab', v: 1,
//   title, tuning: [midi,…]   // une valeur MIDI par corde, index 0 = corde la plus GRAVE (comme theory.js) ; 4 à 8 cordes
//   tuningName, capo: 0, frets: 24 (nombre de cases max), tempo: 120 (BPM de la noire), timeSig: [4,4],
//   measures: [Measure…], sections: [{ id, name, from, to }]   // from/to : indices de mesures inclusifs
// }
// Measure = { id, timeSig?: [n,d], tempo?: BPM (changement de tempo à partir de cette mesure), marker?: 'Intro',
//             repeatStart?: true, repeatEnd?: N (nombre TOTAL de passages, ≥ 2), ending?: 1|2 (volta), beats: [Beat…] }
// Beat    = { dur: ticks, rest?: true, notes: [Note…], text?: 'annotation', chord?: 'E5', barre?: { fret, from, to },
//             strum?: 'down'|'up' }               // notes simultanées = accord ; rest ⇒ notes vide
// Note    = { s: corde (0 = grave), f: case (0 = corde à vide), // + techniques, toutes optionnelles :
//             tie: true            // tenue : prolonge la note précédente de la même corde (pas de nouvelle attaque)
//             link: 'h' | 'p'      // hammer-on / pull-off vers la note SUIVANTE de la même corde
//             slide: 'to' | 'in' | 'out-up' | 'out-down'   // 'to' = glissé vers la note suivante de la même corde
//             bend: { to: demi-tons (2 = ton entier), release?: demi-tons }   // tirer puis (option) relâcher vers `release`
//             pm: true (palm mute) · vib: true (vibrato) · trem: true (trémolo / picking rapide) · mute: true (étouffée, X)
//             ghost: true (note fantôme, entre parenthèses) · tap: true (tapping)
//             harm: 'nat' | 'art' | 'pinch' } // harmonique naturelle / artificielle / « pinch »
// Durées en TICKS : TPQ = 48 par noire (ronde 192, blanche 96, croche 24, double 12, triple 6 ; triolets : 64/32/16/8/4).
// Un accord barré se note au niveau du beat (`barre`) ; une corde à vide est simplement f = 0.

export const TPQ = 48;
export const FORMAT = 'underground-tab';
export const MAX_FRET = 24;

export const BASES = { w: 192, h: 96, q: 48, e: 24, s: 12, t: 6 };
export const BASE_LABEL = { w: 'ronde', h: 'blanche', q: 'noire', e: 'croche', s: 'double-croche', t: 'triple-croche' };

/** Toutes les durées représentables : simples, pointées, doublement pointées et triolets. */
export const VALID_DURS = (() => {
  const set = new Set();
  for (const b of Object.values(BASES)) {
    set.add(b); set.add(b * 1.5);
    if (Number.isInteger(b * 1.75)) set.add(b * 1.75);
    if (Number.isInteger((b * 2) / 3)) set.add((b * 2) / 3);
  }
  return [...set].filter(Number.isInteger).sort((a, b) => b - a);
})();

/** ticks -> { base:'q', dots:0, tuplet:null|3 } (null si non représentable). */
export function describeDur(ticks) {
  for (const [id, b] of Object.entries(BASES)) {
    if (ticks === b) return { base: id, dots: 0, tuplet: null };
    if (ticks === b * 1.5) return { base: id, dots: 1, tuplet: null };
    if (ticks === b * 1.75) return { base: id, dots: 2, tuplet: null };
    if (ticks * 3 === b * 2) return { base: id, dots: 0, tuplet: 3 };
  }
  return null;
}
export function durLabel(ticks) {
  const d = describeDur(ticks);
  if (!d) return `${ticks} ticks`;
  return BASE_LABEL[d.base] + (d.dots === 1 ? ' pointée' : d.dots === 2 ? ' double-pointée' : '') + (d.tuplet ? ' (triolet)' : '');
}
/** Découpe un reste de ticks en durées valides (glouton, de la plus grande à la plus petite). */
export function splitDur(ticks) {
  const out = [];
  let left = ticks;
  while (left > 0) {
    const d = VALID_DURS.find((v) => v <= left);
    if (!d) break;
    out.push(d); left -= d;
  }
  return out;
}

export const TECHNIQUES = [
  { id: 'bend', label: 'Bend', symbol: 'b' },
  { id: 'release', label: 'Release bend', symbol: 'r' },
  { id: 'slide', label: 'Slide', symbol: '/' },
  { id: 'hammer', label: 'Hammer-on', symbol: 'h' },
  { id: 'pull', label: 'Pull-off', symbol: 'p' },
  { id: 'pm', label: 'Palm mute', symbol: 'P.M.' },
  { id: 'harm', label: 'Harmonique', symbol: '<>' },
  { id: 'vib', label: 'Vibrato', symbol: '~' },
  { id: 'trem', label: 'Trémolo', symbol: 'tr' },
  { id: 'mute', label: 'Étouffée', symbol: 'x' },
  { id: 'ghost', label: 'Ghost note', symbol: '()' },
  { id: 'tap', label: 'Tapping', symbol: 'T' },
  { id: 'tie', label: 'Liaison / tenue', symbol: '⌒' },
  { id: 'barre', label: 'Barré', symbol: 'B' },
];

let idCounter = 0;
export const mid = () => 'm' + Date.now().toString(36).slice(-4) + (idCounter++).toString(36) + Math.random().toString(36).slice(2, 5);

// ---------- hauteurs ----------
const NAT_HARM = { 12: 12, 7: 19, 19: 19, 5: 24, 24: 24, 4: 28, 9: 28, 16: 28, 3: 31 };
/** Hauteur MIDI réellement sonnante d'une note (capo, harmoniques comprises). */
export function notePitch(tab, n) {
  const open = tab.tuning[n.s] + (tab.capo || 0);
  if (n.harm === 'nat') return open + (NAT_HARM[n.f] ?? n.f + 12);
  if (n.harm === 'art' || n.harm === 'pinch') return open + n.f + 12;
  return open + n.f;
}
/** Hauteur de la note frettée (sans effet d'harmonique) — sert au manche et à l'affichage. */
export const frettedPitch = (tab, n) => tab.tuning[n.s] + (tab.capo || 0) + n.f;

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const midiNote = (m) => NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
export const noteNameOf = (m) => NAMES[((m % 12) + 12) % 12];

export const STANDARD = {
  4: [28, 33, 38, 43], // basse EADG
  5: [23, 28, 33, 38, 43], // basse BEADG
  6: [40, 45, 50, 55, 59, 64],
  7: [35, 40, 45, 50, 55, 59, 64],
  8: [30, 35, 40, 45, 50, 55, 59, 64],
};
export function tuningLabel(midis, known = []) {
  const hit = known.find((t) => t.strings && t.strings.length === midis.length && t.strings.every((s, i) => s === midis[i]));
  if (hit) return hit.label;
  return [...midis].map(noteNameOf).join(' ');
}

// ---------- mesures ----------
export function effectiveTimeSig(tab, mi) {
  for (let i = mi; i >= 0; i--) if (tab.measures[i]?.timeSig) return tab.measures[i].timeSig;
  return tab.timeSig || [4, 4];
}
export const capacityOf = (ts) => ts[0] * (192 / ts[1]);
export const measureCapacity = (tab, mi) => capacityOf(effectiveTimeSig(tab, mi));
export const measureUsed = (m) => m.beats.reduce((s, b) => s + b.dur, 0);

export const restBeat = (dur) => ({ dur, rest: true, notes: [] });
export const noteBeat = (dur, notes = []) => ({ dur, notes, ...(notes.length ? {} : { rest: true }) });

function fillRests(m, cap) {
  const used = measureUsed(m);
  if (used < cap) for (const d of splitDur(cap - used)) m.beats.push(restBeat(d));
  return m;
}
function trimTo(m, cap, protectIndex = -1) {
  // enlève d'abord les silences de queue, puis raccourcit le dernier beat
  let over = measureUsed(m) - cap;
  for (let i = m.beats.length - 1; i >= 0 && over > 0; i--) {
    if (i === protectIndex) continue;
    const b = m.beats[i];
    if (!b.rest) continue;
    if (b.dur <= over) { over -= b.dur; m.beats.splice(i, 1); }
    else { const keep = b.dur - over; over = 0; const parts = splitDur(keep); b.dur = parts[0]; for (const p of parts.slice(1)) m.beats.splice(i + 1, 0, restBeat(p)); }
  }
  return m;
}
/** Fusionne les silences consécutifs de même ensemble en durées valides. */
export function mergeRests(m) {
  const out = [];
  let run = 0;
  const flush = () => { if (run) { for (const d of splitDur(run)) out.push(restBeat(d)); run = 0; } };
  for (const b of m.beats) { if (b.rest && !b.text && !b.chord) run += b.dur; else { flush(); out.push(b); } }
  flush();
  m.beats = out;
  return m;
}
export function emptyMeasure(tab, mi = tab.measures.length, grid = 24) {
  const cap = measureCapacity(tab, Math.min(mi, tab.measures.length));
  const m = { id: mid(), beats: [] };
  for (let t = 0; t + grid <= cap; t += grid) m.beats.push(restBeat(grid));
  return fillRests(m, cap);
}
export function createTab({ title = '', tuning = STANDARD[6], tuningName = '', tempo = 120, timeSig = [4, 4], measures = 4, capo = 0, grid = 24 } = {}) {
  const tab = { format: FORMAT, v: 1, title, tuning: [...tuning], tuningName: tuningName || tuningLabel(tuning), capo, frets: MAX_FRET, tempo, timeSig: [...timeSig], measures: [], sections: [] };
  for (let i = 0; i < measures; i++) tab.measures.push(emptyMeasure(tab, i, grid));
  return tab;
}

// ---------- édition (mutent la tablature passée et la renvoient) ----------
export function setNote(tab, mi, bi, s, f, tech = {}) {
  const b = tab.measures[mi]?.beats[bi];
  if (!b) throw new Error('Beat introuvable');
  if (s < 0 || s >= tab.tuning.length) throw new Error('Corde invalide');
  if (f < 0 || f > (tab.frets || MAX_FRET)) throw new Error('Case invalide');
  delete b.rest;
  const note = { s, f, ...tech };
  b.notes = b.notes.filter((n) => n.s !== s);
  b.notes.push(note);
  b.notes.sort((a, c) => a.s - c.s);
  return note;
}
export function removeNote(tab, mi, bi, s) {
  const b = tab.measures[mi]?.beats[bi];
  if (!b) return;
  b.notes = b.notes.filter((n) => n.s !== s);
  if (!b.notes.length) { b.rest = true; delete b.barre; delete b.strum; }
}
export function clearBeat(tab, mi, bi) {
  const b = tab.measures[mi]?.beats[bi];
  if (!b) return;
  b.notes = []; b.rest = true; delete b.barre; delete b.strum; delete b.chord;
}
/** Applique/retire une technique sur une note existante (value=undefined ⇒ retire). */
export function setTech(tab, mi, bi, s, key, value) {
  const n = tab.measures[mi]?.beats[bi]?.notes.find((x) => x.s === s);
  if (!n) return null;
  if (value === undefined || value === false || value === null) delete n[key]; else n[key] = value;
  return n;
}
export function setBeatDur(tab, mi, bi, ticks) {
  const m = tab.measures[mi];
  const b = m?.beats[bi];
  if (!b || !VALID_DURS.includes(ticks)) return false;
  b.dur = ticks;
  const cap = measureCapacity(tab, mi);
  if (measureUsed(m) > cap) trimTo(m, cap, bi);
  if (measureUsed(m) < cap) fillRests(m, cap);
  return measureUsed(m) === cap;
}
export function insertBeat(tab, mi, bi, dur = 24) {
  const m = tab.measures[mi];
  m.beats.splice(bi, 0, restBeat(dur));
  const cap = measureCapacity(tab, mi);
  if (measureUsed(m) > cap) trimTo(m, cap, bi);
  return measureUsed(m) <= cap;
}
/** Supprime un beat en conservant la durée de la mesure (le temps libéré devient silence). */
export function deleteBeat(tab, mi, bi) {
  const m = tab.measures[mi];
  const b = m.beats[bi];
  if (!b) return;
  m.beats[bi] = restBeat(b.dur);
  mergeRests(m);
}
/** Coupe un beat en deux moitiés égales si possible (croche → 2 doubles). */
export function splitBeat(tab, mi, bi) {
  const m = tab.measures[mi];
  const b = m.beats[bi];
  const half = b.dur / 2;
  if (!b || !VALID_DURS.includes(half)) return false;
  b.dur = half;
  m.beats.splice(bi + 1, 0, restBeat(half));
  return true;
}

// ---------- mesures : insertion, copie, déplacement ----------
export const cloneMeasure = (m) => ({ ...JSON.parse(JSON.stringify(m)), id: mid() });
export function insertMeasure(tab, at, grid = 24) {
  const m = emptyMeasure(tab, at, grid);
  tab.measures.splice(at, 0, m);
  shiftSections(tab, at, 1);
  return m;
}
export function duplicateMeasure(tab, i) {
  const c = cloneMeasure(tab.measures[i]);
  delete c.marker; delete c.repeatStart; delete c.repeatEnd; delete c.ending;
  tab.measures.splice(i + 1, 0, c);
  shiftSections(tab, i + 1, 1);
  return c;
}
export function pasteMeasure(tab, i, clip) {
  const old = tab.measures[i];
  tab.measures[i] = { ...cloneMeasure(clip), id: old.id };
  return tab.measures[i];
}
export function deleteMeasure(tab, i) {
  if (tab.measures.length <= 1) { tab.measures[0] = emptyMeasure(tab, 0); return; }
  tab.measures.splice(i, 1);
  shiftSections(tab, i, -1);
}
export function moveMeasure(tab, from, to) {
  if (from === to || to < 0 || to >= tab.measures.length) return;
  const [m] = tab.measures.splice(from, 1);
  tab.measures.splice(to, 0, m);
}
function shiftSections(tab, at, delta) {
  tab.sections = (tab.sections || []).map((s) => {
    let { from, to } = s;
    if (delta > 0) { if (at <= from) { from += delta; to += delta; } else if (at <= to) to += delta; }
    else { if (at < from) { from += delta; to += delta; } else if (at <= to) to = Math.max(from, to + delta); }
    return { ...s, from: Math.max(0, from), to: Math.max(0, to) };
  }).filter((s) => s.from < tab.measures.length);
}
export function setSection(tab, name, from, to) {
  const id = 's' + mid();
  tab.sections = (tab.sections || []).filter((s) => !(s.from === from && s.to === to));
  tab.sections.push({ id, name, from, to });
  tab.sections.sort((a, b) => a.from - b.from);
  return id;
}
/** Extrait une sous-tablature (copie profonde) : sert aux sections et aux boucles. */
export function slice(tab, from, to) {
  const c = JSON.parse(JSON.stringify(tab));
  c.measures = c.measures.slice(from, to + 1).map((m) => ({ ...m, id: mid() }));
  c.sections = [];
  const ts = effectiveTimeSig(tab, from);
  c.timeSig = [...ts];
  return c;
}

// ---------- accordage ----------
/**
 * Change l'accordage / le nombre de cordes.
 * mode 'frets' : on garde les numéros de cases (la hauteur change) ; mode 'pitches' : on garde la hauteur (la case change).
 * Les cordes sont alignées par l'AIGU (l'ajout d'une corde se fait par le grave). Renvoie le nombre de notes perdues.
 */
export function setTuning(tab, midis, { mode = 'frets', name } = {}) {
  const oldLen = tab.tuning.length, newLen = midis.length;
  const shift = newLen - oldLen;
  let dropped = 0;
  const oldTuning = tab.tuning;
  for (const m of tab.measures) for (const b of m.beats) {
    const kept = [];
    for (const n of b.notes) {
      const s2 = n.s + shift;
      if (s2 < 0 || s2 >= newLen) { dropped++; continue; }
      if (mode === 'pitches') {
        const f2 = oldTuning[n.s] + n.f - midis[s2];
        if (f2 < 0 || f2 > (tab.frets || MAX_FRET)) { dropped++; continue; }
        kept.push({ ...n, s: s2, f: f2 });
      } else kept.push({ ...n, s: s2 });
    }
    b.notes = kept;
    if (!kept.length) { b.rest = true; delete b.barre; }
  }
  tab.tuning = [...midis];
  tab.tuningName = name || tuningLabel(midis);
  return dropped;
}
export function transpose(tab, semis) {
  let bad = 0;
  for (const m of tab.measures) for (const b of m.beats) for (const n of b.notes) {
    const f = n.f + semis;
    if (f < 0 || f > (tab.frets || MAX_FRET)) bad++;
  }
  if (bad) return { ok: false, bad };
  for (const m of tab.measures) for (const b of m.beats) for (const n of b.notes) n.f += semis;
  return { ok: true, bad: 0 };
}

// ---------- lecture : répétitions, tempo, temps ----------
/** Ordre de lecture des mesures (répétitions et alternatives de fin développées). */
export function playOrder(tab) {
  const order = [];
  const counts = new Map();
  let start = 0, pass = 1, i = 0, guard = 0;
  const n = tab.measures.length;
  while (i < n && guard++ < 10000) {
    const m = tab.measures[i];
    if (m.repeatStart) start = i;
    if (m.ending && m.ending !== pass) { i++; continue; }
    order.push({ mi: i, pass });
    if (m.repeatEnd >= 2) {
      const c = counts.get(`e${i}`) || 1;
      if (c < m.repeatEnd) { counts.set(`e${i}`, c + 1); pass = c + 1; i = start; continue; }
      counts.delete(`e${i}`); pass = 1;
    }
    i++;
  }
  return order;
}

/**
 * Chronologie de lecture : une entrée par beat joué, avec ses dates en secondes à la vitesse 1.
 * speed < 1 ralentit (hauteurs inchangées : on ne change que les dates).
 */
export function timeline(tab, { speed = 1 } = {}) {
  const beats = [];
  const measures = [];
  let t = 0, abs = 0; // abs : ticks cumulés dans l'ordre de lecture (indépendant de la vitesse)
  let tempo = tab.tempo || 120;
  // tempo effectif en entrée de chaque mesure (le dernier changement précédent l'emporte)
  const tempoAt = (mi) => { let tp = tab.tempo || 120; for (let k = 0; k <= mi; k++) if (tab.measures[k].tempo) tp = tab.measures[k].tempo; return tp; };
  for (const { mi, pass } of playOrder(tab)) {
    const m = tab.measures[mi];
    tempo = tempoAt(mi);
    const spt = 60 / (tempo * TPQ * speed);
    const t0 = t, abs0 = abs;
    let tick = 0;
    m.beats.forEach((b, bi) => {
      beats.push({ mi, bi, pass, t0: t, dur: b.dur * spt, tick, ticks: b.dur, abs, tempo, beat: b });
      t += b.dur * spt; tick += b.dur; abs += b.dur;
    });
    measures.push({ mi, pass, t0, t1: t, tempo, abs0, abs1: abs });
  }
  return { beats, measures, total: t, totalTicks: abs };
}
/** Durée en secondes (tempo d'origine, répétitions comprises). */
export const durationOf = (tab) => timeline(tab).total;
export const barsPlayed = (tab) => playOrder(tab).length;

// ---------- contrôle ----------
export function validateTab(tab) {
  const issues = [];
  if (tab.format !== FORMAT) issues.push({ level: 'error', msg: 'Format inconnu' });
  const n = tab.tuning?.length || 0;
  if (n < 4 || n > 8) issues.push({ level: 'error', msg: `Nombre de cordes invalide (${n})` });
  tab.measures.forEach((m, mi) => {
    const cap = measureCapacity(tab, mi), used = measureUsed(m);
    if (used !== cap) issues.push({ level: 'warn', measure: mi, msg: `Mesure ${mi + 1} : ${used} ticks au lieu de ${cap}` });
    m.beats.forEach((b, bi) => {
      if (!VALID_DURS.includes(b.dur)) issues.push({ level: 'warn', measure: mi, beat: bi, msg: `Durée non représentable (${b.dur})` });
      const seen = new Set();
      for (const x of b.notes) {
        if (x.s < 0 || x.s >= n) issues.push({ level: 'error', measure: mi, beat: bi, msg: `Corde ${x.s} inexistante` });
        if (x.f < 0 || x.f > (tab.frets || MAX_FRET)) issues.push({ level: 'error', measure: mi, beat: bi, msg: `Case ${x.f} hors manche` });
        if (seen.has(x.s)) issues.push({ level: 'error', measure: mi, beat: bi, msg: `Deux notes sur la corde ${x.s + 1}` });
        seen.add(x.s);
      }
    });
  });
  return issues;
}

/** Remet d'aplomb une tablature importée/générée : ids, silences manquants, bornes. Renvoie le nombre de corrections. */
export function normalizeTab(tab) {
  let fixes = 0;
  tab.format = FORMAT; tab.v = 1;
  tab.frets ||= MAX_FRET; tab.capo ||= 0; tab.tempo ||= 120; tab.timeSig ||= [4, 4];
  tab.tuningName ||= tuningLabel(tab.tuning);
  tab.sections ||= [];
  tab.measures.forEach((m, mi) => {
    m.id ||= mid();
    m.beats ||= [];
    const cap = measureCapacity(tab, mi);
    for (const b of m.beats) {
      b.notes ||= [];
      b.notes = b.notes.filter((x) => { const ok = x.s >= 0 && x.s < tab.tuning.length && x.f >= 0 && x.f <= tab.frets; if (!ok) fixes++; return ok; });
      if (!b.notes.length) b.rest = true; else delete b.rest;
      b.notes.sort((a, c) => a.s - c.s);
    }
    if (measureUsed(m) > cap) { trimTo(m, cap); fixes++; }
    if (measureUsed(m) < cap) { fillRests(m, cap); fixes++; }
  });
  return fixes;
}

export function tabStats(tab) {
  let notes = 0, beats = 0;
  for (const m of tab.measures) for (const b of m.beats) { if (!b.rest) beats++; notes += b.notes.length; }
  const tl = timeline(tab);
  return { measures: tab.measures.length, bars: barsPlayed(tab), notes, beats, seconds: tl.total, tempo: tab.tempo };
}

/** Hauteurs de toutes les notes (pour estimer la gamme/le registre d'une tablature). */
export function allPitches(tab) {
  const out = [];
  for (const m of tab.measures) for (const b of m.beats) for (const n of b.notes) out.push(notePitch(tab, n));
  return out;
}

/** Vrai si la tablature ne contient aucune note. */
export const isEmptyTab = (tab) => tab.measures.every((m) => m.beats.every((b) => !b.notes.length));
