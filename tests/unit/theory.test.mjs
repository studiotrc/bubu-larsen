import test from 'node:test';
import assert from 'node:assert/strict';
import {
  scaleNotes, diatonicChords, parseChord, parseProgression, powerChordShape, tuningMidis, noteToMidi, midiToFreq,
  fretboardPositions, chordVoicing, transposeChordName, suggestMoves, scalePcs, pcFromName, tabTemplate, prefersFlat,
} from '../../app/js/audio/theory.js';

test('gammes : notation ♯/♭ cohérente', () => {
  assert.deepEqual(scaleNotes(9, 'minor'), ['A', 'B', 'C', 'D', 'E', 'F', 'G']);
  assert.deepEqual(scaleNotes(2, 'minor'), ['D', 'E', 'F', 'G', 'A', 'Bb', 'C']);
  assert.deepEqual(scaleNotes(4, 'phrygian'), ['E', 'F', 'G', 'A', 'B', 'C', 'D']);
  assert.deepEqual(scaleNotes(9, 'phrygianDominant'), ['A', 'Bb', 'C#', 'D', 'E', 'F', 'G']);
  assert.deepEqual(scaleNotes(4, 'minorPent'), ['E', 'G', 'A', 'B', 'D']);
  assert.equal(prefersFlat(0, 'minor'), true); // Do mineur = 3 bémols
  assert.equal(prefersFlat(4, 'minor'), false); // Mi mineur = 1 dièse
});

test('accords diatoniques : La mineur naturel', () => {
  const triads = diatonicChords(9, 'minor', 3).map((c) => c.name);
  assert.deepEqual(triads, ['Am', 'Bdim', 'C', 'Dm', 'Em', 'F', 'G']);
  const sevenths = diatonicChords(9, 'minor', 4).map((c) => c.name);
  assert.deepEqual(sevenths, ['Am7', 'Bm7b5', 'Cmaj7', 'Dm7', 'Em7', 'Fmaj7', 'G7']);
});

test('accords diatoniques : phrygien et chiffrage romain', () => {
  const ch = diatonicChords(4, 'phrygian', 3);
  assert.deepEqual(ch.map((c) => c.name), ['Em', 'F', 'G', 'Am', 'Bdim', 'C', 'Dm']);
  assert.deepEqual(ch.map((c) => c.numeral), ['i', 'bII', 'bIII', 'iv', 'v°', 'bVI', 'bvii']);
});

test('gammes non heptatoniques : pas d’accords diatoniques', () => {
  assert.deepEqual(diatonicChords(9, 'minorPent', 3), []);
});

test('analyse d’accords et de progressions', () => {
  assert.deepEqual(parseChord('F#m7').pcs, [6, 9, 1, 4]);
  assert.equal(parseChord('Bbmaj7').rootPc, 10);
  assert.equal(parseChord('A5').quality, '5');
  assert.equal(parseChord('H'), null);
  assert.equal(parseChord('Axyz'), null);
  const { chords, unknown } = parseProgression('Am - F - G5 | Em  Zz');
  assert.deepEqual(chords.map((c) => c.name), ['Am', 'F', 'G5', 'Em']);
  assert.deepEqual(unknown, ['Zz']);
  assert.equal(transposeChordName('Am7', 3), 'Cm7');
  assert.equal(transposeChordName('E5', -2, false), 'D5');
});

test('power chords : forme sur le manche pour chaque accordage', () => {
  const std = tuningMidis('standard');
  assert.equal(powerChordShape(std, pcFromName('A')).label, '5-7-7');
  assert.equal(powerChordShape(std, pcFromName('E')).label, '0-2-2');
  const dropD = tuningMidis('dropD');
  assert.equal(powerChordShape(dropD, pcFromName('D')).label, '0-0-0');
  assert.equal(powerChordShape(dropD, pcFromName('A')).label, '7-7-7');
  const dropC = tuningMidis('dropC');
  assert.equal(powerChordShape(dropC, pcFromName('C')).label, '0-0-0');
  assert.equal(powerChordShape(dropC, pcFromName('D')).label, '2-2-2');
  // vérifie les hauteurs réelles : fondamentale, quinte, octave
  const s = powerChordShape(std, pcFromName('G'));
  const notes = s.strings.map(({ string, fret }) => std[string] + fret);
  assert.equal(notes[1] - notes[0], 7);
  assert.equal(notes[2] - notes[0], 12);
});

test('MIDI / fréquences / manche', () => {
  assert.equal(noteToMidi('A4'), 69);
  assert.equal(noteToMidi('E2'), 40);
  assert.equal(noteToMidi('C#3'), 49);
  assert.ok(Math.abs(midiToFreq(69) - 440) < 1e-9);
  const pos = fretboardPositions(tuningMidis('standard'), new Set(scalePcs(9, 'minorPent')), 12);
  // pentatonique de La mineur (A C D E G) sur la corde de Mi grave : Mi(0) Sol(3) La(5) Do(8) Ré(10) Mi(12)
  const low = pos.filter((p) => p.string === 0).map((p) => p.fret);
  assert.deepEqual(low, [0, 3, 5, 8, 10, 12]);
});

test('voicing d’écoute : fondamentale au grave, 4 à 6 notes', () => {
  const m = tuningMidis('dropD');
  const v = chordVoicing(m, [0, 7], pcFromName('D'));
  assert.deepEqual(v, [38, 45, 50]);
  const v2 = chordVoicing(m, [0, 3, 7], pcFromName('A'));
  assert.equal(v2[0] % 12, 9);
  assert.ok(v2.length >= 4 && v2.length <= 6);
  assert.deepEqual(v2, [...v2].sort((a, b) => a - b));
});

test('suggestions : retour tonique d’abord, diatonique avant chromatique', () => {
  const moves = suggestMoves(pcFromName('E'), 'phrygian', pcFromName('A'));
  assert.equal(moves[0].isTonic, true);
  assert.equal(moves[0].chord, 'E5');
  const firstOut = moves.findIndex((m) => !m.inScale);
  assert.ok(moves.slice(0, firstOut).every((m) => m.inScale || m.isTonic));
  assert.equal(moves.length, 11);
});

test('gabarit de tablature', () => {
  const t = tabTemplate('dropD', 8).split('\n');
  assert.equal(t.length, 6);
  assert.ok(t[5].startsWith('D '));
  assert.ok(t[0].startsWith('E '));
});
