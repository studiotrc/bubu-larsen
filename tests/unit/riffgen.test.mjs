import test from 'node:test';
import assert from 'node:assert/strict';
import { generateRiff, RIFF_STYLES, prng } from '../../app/js/tab/riffgen.js';
import { validateTab, notePitch, measureCapacity } from '../../app/js/tab/model.js';
import { noteEvents } from '../../app/js/tab/events.js';
import { toText, toMidi } from '../../app/js/tab/export.js';
import { toMusicXML } from '../../app/js/tab/musicxml.js';
import { scalePcs } from '../../app/js/audio/theory.js';

test('chaque style produit une tablature valide, complète et audible, pour plusieurs accordages et gammes', () => {
  for (const style of RIFF_STYLES.map((s) => s.id)) for (const tuning of ['standard', 'dropD', 'dropC', 'bStd', 'dadgad']) for (const scale of ['minor', 'phrygian', 'bluesMinor']) for (const seed of [1, 7, 42]) {
    const tab = generateRiff({ style, tuning, scale, root: 2, bars: 4, seed });
    assert.equal(validateTab(tab).length, 0, `${style}/${tuning}/${scale}/${seed}`);
    assert.equal(tab.measures.length, 4);
    tab.measures.forEach((m, i) => assert.equal(m.beats.reduce((s, b) => s + b.dur, 0), measureCapacity(tab, i)));
    assert.ok(noteEvents(tab).events.length >= 2, `sans notes : ${style}`);
  }
});
test('même graine = même riff ; graine différente = riff différent', () => {
  const strip = (t) => JSON.stringify(t.measures.map((m) => m.beats));
  const a = generateRiff({ style: 'crust', seed: 5, bars: 4 }), b = generateRiff({ style: 'crust', seed: 5, bars: 4 }), c = generateRiff({ style: 'noise', seed: 6, bars: 4 }), d = generateRiff({ style: 'noise', seed: 7, bars: 4 });
  assert.equal(strip(a), strip(b)); assert.notEqual(strip(c), strip(d));
});
test('les notes sont dans la gamme (hors styles chromatiques) et les accords sont des quintes justes', () => {
  const root = 9, tab = generateRiff({ style: 'doom', root, scale: 'minor', bars: 4, seed: 3 });
  const set = new Set(scalePcs(root, 'minor'));
  for (const m of tab.measures) for (const b of m.beats) for (const n of b.notes) assert.ok(set.has(((notePitch(tab, n) % 12) + 12) % 12), 'hors gamme');
  const chord = tab.measures[0].beats.find((b) => b.notes.length === 2);
  assert.equal(notePitch(tab, chord.notes[1]) - notePitch(tab, chord.notes[0]), 7);
});
test('le riff se laisse exporter en texte, MIDI et MusicXML', () => {
  const tab = generateRiff({ style: 'gallop', seed: 9, bars: 2 });
  assert.match(toText(tab), /\|/); assert.ok(toMidi(tab).bytes.length > 40); assert.match(toMusicXML(tab).xml, /<score-partwise/);
});
test('prng déterministe', () => { const r = prng(3), s = prng(3); assert.equal(r(), s()); });
