// Théorie musicale pour guitaristes (pur JS, testable sous Node).

export const NOTE_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const NOTE_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const FLAT_MAJOR_ROOTS = new Set([5, 10, 3, 8, 1, 6]);
export const mod12 = (n) => ((n % 12) + 12) % 12;

/** parent = décalage (en demi-tons) de la tonique vers la tonique du majeur parent : sert à choisir ♯ ou ♭. */
export const SCALES = {
  minor: { label: 'Mineur naturel (éolien)', ints: [0, 2, 3, 5, 7, 8, 10], parent: 3 },
  phrygian: { label: 'Phrygien', ints: [0, 1, 3, 5, 7, 8, 10], parent: 8 },
  phrygianDominant: { label: 'Phrygien dominant', ints: [0, 1, 4, 5, 7, 8, 10], parent: 8 },
  harmonicMinor: { label: 'Mineur harmonique', ints: [0, 2, 3, 5, 7, 8, 11], parent: 3 },
  locrian: { label: 'Locrien', ints: [0, 1, 3, 5, 6, 8, 10], parent: 1 },
  dorian: { label: 'Dorien', ints: [0, 2, 3, 5, 7, 9, 10], parent: 10 },
  doubleHarmonic: { label: 'Double harmonique (byzantine)', ints: [0, 1, 4, 5, 7, 8, 11], parent: 0 },
  minorPent: { label: 'Pentatonique mineure', ints: [0, 3, 5, 7, 10], parent: 3 },
  bluesMinor: { label: 'Blues mineur', ints: [0, 3, 5, 6, 7, 10], parent: 3 },
  major: { label: 'Majeur', ints: [0, 2, 4, 5, 7, 9, 11], parent: 0 },
  lydian: { label: 'Lydien', ints: [0, 2, 4, 6, 7, 9, 11], parent: 7 },
  mixolydian: { label: 'Mixolydien', ints: [0, 2, 4, 5, 7, 9, 10], parent: 5 },
  majorPent: { label: 'Pentatonique majeure', ints: [0, 2, 4, 7, 9], parent: 0 },
  wholeTone: { label: 'Ton entier', ints: [0, 2, 4, 6, 8, 10], parent: 0 },
  diminished: { label: 'Diminuée (ton–demi-ton)', ints: [0, 2, 3, 5, 6, 8, 9, 11], parent: 0 },
};
const MAJOR = SCALES.major.ints;

export function prefersFlat(rootPc, scaleKey = 'major') {
  const parent = SCALES[scaleKey]?.parent ?? 0;
  return FLAT_MAJOR_ROOTS.has(mod12(rootPc + parent));
}
export const noteName = (pc, flat = false) => (flat ? NOTE_FLAT : NOTE_SHARP)[mod12(pc)];

export function pcFromName(name) {
  const m = /^([A-Ga-g])([#b♯♭]?)$/.exec(String(name).trim());
  if (!m) return null;
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1].toUpperCase()];
  const acc = m[2] === '#' || m[2] === '♯' ? 1 : m[2] === 'b' || m[2] === '♭' ? -1 : 0;
  return mod12(base + acc);
}

export function scalePcs(rootPc, scaleKey) {
  return SCALES[scaleKey].ints.map((i) => mod12(rootPc + i));
}
const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/**
 * Orthographe « de partition » : une lettre par degré pour les gammes à 7 notes
 * (La phrygien dominant = A Bb C# D E F G), sinon repli sur ♯/♭ selon la tonalité.
 */
export function spellScale(rootPc, scaleKey) {
  const flat = prefersFlat(rootPc, scaleKey);
  const pcs = scalePcs(rootPc, scaleKey);
  if (pcs.length !== 7) return pcs.map((pc) => noteName(pc, flat));
  const start = LETTERS.indexOf(noteName(rootPc, flat)[0]);
  return pcs.map((pc, i) => {
    const letter = LETTERS[(start + i) % 7];
    let acc = mod12(pc - LETTER_PC[letter]);
    if (acc > 6) acc -= 12;
    if (Math.abs(acc) > 1) return noteName(pc, flat);
    return letter + (acc === 1 ? '#' : acc === -1 ? 'b' : '');
  });
}

export function scaleNotes(rootPc, scaleKey) {
  return spellScale(rootPc, scaleKey);
}

// ---------- Accords ----------
export const QUALITIES = [
  { id: '', ints: [0, 4, 7], label: 'majeur' },
  { id: 'm', ints: [0, 3, 7], label: 'mineur' },
  { id: 'dim', ints: [0, 3, 6], label: 'diminué' },
  { id: 'aug', ints: [0, 4, 8], label: 'augmenté' },
  { id: 'sus2', ints: [0, 2, 7], label: 'sus2' },
  { id: 'sus4', ints: [0, 5, 7], label: 'sus4' },
  { id: '5', ints: [0, 7], label: 'power chord' },
  { id: '7', ints: [0, 4, 7, 10], label: 'septième de dominante' },
  { id: 'maj7', ints: [0, 4, 7, 11], label: 'septième majeure' },
  { id: 'm7', ints: [0, 3, 7, 10], label: 'mineur septième' },
  { id: 'm7b5', ints: [0, 3, 6, 10], label: 'demi-diminué' },
  { id: 'dim7', ints: [0, 3, 6, 9], label: 'diminué septième' },
  { id: 'mMaj7', ints: [0, 3, 7, 11], label: 'mineur septième majeure' },
  { id: 'maj7#5', ints: [0, 4, 8, 11], label: 'septième majeure augmentée' },
];
const qBySig = new Map(QUALITIES.map((q) => [q.ints.join(','), q]));
const qById = new Map(QUALITIES.map((q) => [q.id, q]));

const SUFFIX_ALIAS = {
  '': '', maj: '', M: '', m: 'm', min: 'm', dim: 'dim', '°': 'dim', aug: 'aug', '+': 'aug', sus2: 'sus2', sus4: 'sus4', sus: 'sus4',
  '5': '5', '7': '7', maj7: 'maj7', M7: 'maj7', '△7': 'maj7', m7: 'm7', min7: 'm7', m7b5: 'm7b5', 'ø': 'm7b5', 'ø7': 'm7b5', dim7: 'dim7', '°7': 'dim7', mMaj7: 'mMaj7', 'mM7': 'mMaj7', 'maj7#5': 'maj7#5',
};

export function qualityOf(ints) { return qBySig.get([...ints].sort((a, b) => a - b).join(',')) || null; }

export function chordName(rootPc, ints, flat = false) {
  const q = qualityOf(ints);
  return noteName(rootPc, flat) + (q ? q.id : `(${ints.join(',')})`);
}

/** "Am7", "F#5", "Bbmaj7" -> { name, rootPc, quality, ints, pcs } ou null. */
export function parseChord(text) {
  const m = /^([A-Ga-g])([#b♯♭]?)(.*)$/.exec(String(text).trim());
  if (!m) return null;
  const suffix = m[3];
  if (!(suffix in SUFFIX_ALIAS)) return null;
  const rootPc = pcFromName(m[1] + m[2]);
  const q = qById.get(SUFFIX_ALIAS[suffix]);
  return { name: m[1].toUpperCase() + m[2] + suffix, rootPc, quality: q.id, ints: q.ints, pcs: q.ints.map((i) => mod12(rootPc + i)) };
}

/** "Am - F - G - Em" -> { chords, unknown } */
export function parseProgression(text) {
  const tokens = String(text || '').split(/[\s,|→]+/).filter((t) => t && !/^[-–—]+$/.test(t));
  const chords = [];
  const unknown = [];
  for (const t of tokens) { const c = parseChord(t); c ? chords.push(c) : unknown.push(t); }
  return { chords, unknown };
}

export function transposeChordName(name, semis, flat = false) {
  const c = parseChord(name);
  if (!c) return name;
  const suffix = name.trim().slice(/^[A-Ga-g][#b♯♭]?/.exec(name.trim())[0].length);
  return noteName(c.rootPc + semis, flat) + suffix;
}

const NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];

/** Accords diatoniques par empilement de tierces (gammes à 7 notes uniquement). size: 3 | 4 */
export function diatonicChords(rootPc, scaleKey, size = 3) {
  const ints = SCALES[scaleKey].ints;
  if (ints.length !== 7) return [];
  const spelled = spellScale(rootPc, scaleKey);
  return ints.map((iv, d) => {
    const stack = [0, 2, 4, 6].slice(0, size).map((k) => ints[(d + k) % 7] + (d + k >= 7 ? 12 : 0) - iv);
    const rel = stack.map((x) => mod12(x));
    const q = qualityOf(rel);
    const chordRoot = mod12(rootPc + iv);
    const acc = iv - MAJOR[d];
    const isMinorish = rel[1] === 3;
    let num = (acc < 0 ? 'b' : acc > 0 ? '#' : '') + (isMinorish ? NUMERALS[d].toLowerCase() : NUMERALS[d]);
    if (q?.id.startsWith('dim')) num += '°';
    if (q?.id === 'aug') num += '+';
    const name = spelled[d] + (q ? q.id : `(${rel.join(',')})`);
    return { degree: d + 1, rootPc: chordRoot, ints: rel, quality: q?.id ?? '?', name, numeral: num, pcs: rel.map((i) => mod12(chordRoot + i)) };
  });
}

// ---------- Intervalles & mouvements ----------
export const INTERVAL_NAMES = ['unisson', 'seconde mineure', 'seconde majeure', 'tierce mineure', 'tierce majeure', 'quarte juste', 'triton', 'quinte juste', 'sixte mineure', 'sixte majeure', 'septième mineure', 'septième majeure'];
const MOVE_NOTES = {
  1: 'phrygien : écrasant, très lourd',
  3: 'saut mineur classique en doom/sludge',
  5: 'quarte : retour naturel, assise',
  6: 'tension maximale, très sombre',
  7: 'quinte : ouverture, relâche la tension',
  8: 'sixte mineure : couleur épique/sombre',
  10: 'septième mineure : slide descendant courant',
  11: 'sensible : tension vers la tonique',
};

/**
 * Pistes d'exploration depuis un accord (en power chords) : chaque candidat indique s'il reste dans la gamme.
 * Ce sont des suggestions déterministes à partir de la théorie, pas une analyse de ton morceau.
 */
export function suggestMoves(tonicPc, scaleKey, fromRootPc) {
  const set = new Set(scalePcs(tonicPc, scaleKey));
  const flat = prefersFlat(tonicPc, scaleKey);
  const out = [];
  for (let iv = 1; iv < 12; iv++) {
    const pc = mod12(fromRootPc + iv);
    out.push({
      interval: iv,
      intervalName: INTERVAL_NAMES[iv],
      chord: noteName(pc, flat) + '5',
      rootPc: pc,
      inScale: set.has(pc),
      isTonic: pc === mod12(tonicPc),
      note: MOVE_NOTES[iv] || '',
    });
  }
  return out.sort((a, b) => (b.isTonic - a.isTonic) || (b.inScale - a.inScale) || (a.interval - b.interval));
}

// ---------- Accordages & manche ----------
export const TUNINGS = [
  { id: 'standard', label: 'E standard', strings: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'] },
  { id: 'dropD', label: 'Drop D', strings: ['D2', 'A2', 'D3', 'G3', 'B3', 'E4'] },
  { id: 'dStd', label: 'D standard (Ré)', strings: ['D2', 'G2', 'C3', 'F3', 'A3', 'D4'] },
  { id: 'dropC#', label: 'Drop C♯', strings: ['C#2', 'G#2', 'C#3', 'F#3', 'A#3', 'D#4'] },
  { id: 'dropC', label: 'Drop C', strings: ['C2', 'G2', 'C3', 'F3', 'A3', 'D4'] },
  { id: 'cStd', label: 'C standard (Do)', strings: ['C2', 'F2', 'A#2', 'D#3', 'G3', 'C4'] },
  { id: 'dropB', label: 'Drop B', strings: ['B1', 'F#2', 'B2', 'E3', 'G#3', 'C#4'] },
  { id: 'bStd', label: 'B standard (Si)', strings: ['B1', 'E2', 'A2', 'D3', 'F#3', 'B3'] },
  { id: 'dropA', label: 'Drop A', strings: ['A1', 'E2', 'A2', 'D3', 'F#3', 'B3'] },
  { id: 'dadgad', label: 'DADGAD', strings: ['D2', 'A2', 'D3', 'G3', 'A3', 'D4'] },
  { id: 'openD', label: 'Open D', strings: ['D2', 'A2', 'D3', 'F#3', 'A3', 'D4'] },
];
export const tuningById = (id) => TUNINGS.find((t) => t.id === id) || TUNINGS[0];

export function noteToMidi(n) {
  const m = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(n);
  if (!m) throw new Error(`Note invalide : ${n}`);
  return 12 * (Number(m[3]) + 1) + pcFromName(m[1] + m[2]);
}
export const midiToFreq = (m) => 440 * 2 ** ((m - 69) / 12);
export const midiName = (m, flat = false) => noteName(m, flat) + (Math.floor(m / 12) - 1);
export const tuningMidis = (t) => (typeof t === 'string' ? tuningById(t) : t).strings.map(noteToMidi);

/** Positions des notes d'un ensemble de classes de hauteur sur le manche. string 0 = corde grave. */
export function fretboardPositions(midis, pcSet, frets = 15) {
  const out = [];
  midis.forEach((open, s) => {
    for (let f = 0; f <= frets; f++) {
      const pc = mod12(open + f);
      if (pcSet.has(pc)) out.push({ string: s, fret: f, pc });
    }
  });
  return out;
}

/** Power chord (fondamentale, quinte, octave) sur les 3 cordes graves, quel que soit l'accordage. */
export function powerChordShape(midis, rootPc) {
  const norm = (f) => { while (f < 0) f += 12; while (f > 12) f -= 12; return f; };
  const f0 = mod12(rootPc - midis[0]);
  const root = midis[0] + f0;
  const f1 = norm(root + 7 - midis[1]);
  const f2 = norm(root + 12 - midis[2]);
  return { frets: [f0, f1, f2], label: `${f0}-${f1}-${f2}`, strings: [0, 1, 2].map((s, i) => ({ string: s, fret: [f0, f1, f2][i] })) };
}

/** Voicing d'écoute (pas une tablature) : fondamentale au grave, notes empilées au-dessus. */
export function chordVoicing(midis, ints, rootPc) {
  const low = midis[0] + mod12(rootPc - midis[0]);
  const body = [...new Set(ints.map((i) => mod12(i)))].sort((a, b) => a - b);
  const notes = body.map((i) => low + i);
  if (body.length === 2) return [...notes, low + 12];
  while (notes.length < 5) {
    const k = notes.length - body.length;
    notes.push(notes[k % body.length] + 12);
  }
  return notes.slice(0, 6);
}

export function tabTemplate(tuningId, cols = 32) {
  const names = tuningById(tuningId).strings.map((s) => s.replace(/\d/, '')).reverse();
  return names.map((n) => `${n.padEnd(2)}|${'-'.repeat(cols)}|`).join('\n');
}
