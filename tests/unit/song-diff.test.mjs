import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSongTab, newSection, newItem, moveIn, retuneTab, songSectionTabs } from '../../app/js/tab/arrange.js';
import { diffTabs, diffFields, diffSongs } from '../../app/js/tab/diff.js';
import { generateRiff } from '../../app/js/tab/riffgen.js';
import { toMidi, parseMidi } from '../../app/js/tab/export.js';
import { tuningMidis } from '../../app/js/audio/theory.js';

const A = generateRiff({ style: 'dbeat', tuning: 'dropD', bars: 2, seed: 1 });
const B = generateRiff({ style: 'doom', tuning: 'dropD', bars: 4, seed: 2, tempo: 60 });
const tabs = new Map([['a', A], ['b', B]]);
const song = () => ({ title: 'T', tempo: 150, sections: [
  Object.assign(newSection('intro'), { items: [newItem('a', { repeat: 2 })] }),
  Object.assign(newSection('chorus'), { repeat: 2, tempo: 70, items: [newItem('b'), newItem('missing')] }),
] });

test('Song Architect : répétitions, marqueurs, tempos, riffs sources intacts', () => {
  const before = JSON.stringify([A, B]);
  const r = buildSongTab(song(), tabs, { titles: new Map([['a', 'A'], ['b', 'B']]) });
  assert.equal(r.tab.measures.length, 2 * 2 + 2 * 4);
  assert.equal(r.tab.measures[0].marker, 'INTRO');
  assert.equal(r.tab.measures[4].marker, 'REFRAIN (1/2)'); assert.equal(r.tab.measures[8].marker, 'REFRAIN (2/2)');
  assert.equal(r.tab.measures[4].tempo, 70);
  assert.equal(r.items.length, 2 + 2); assert.equal(r.items[2].startBar, 4);
  assert.ok(r.warnings.some((w) => /missing/.test(w)), 'riff sans tablature signalé');
  assert.equal(JSON.stringify([A, B]), before, 'les riffs sources ne sont pas modifiés');
  const m = parseMidi(toMidi(r.tab).bytes);
  assert.ok(m.tracks.length >= 1);
});
test('retune conserve les hauteurs', () => {
  const t = JSON.parse(JSON.stringify(A));
  const pitches = (x) => x.measures.flatMap((m) => m.beats.flatMap((b) => b.notes.map((n) => x.tuning[n.s] + n.f))).sort().join();
  const p0 = pitches(t);
  assert.equal(retuneTab(t, tuningMidis('dropC')), 0);
  assert.equal(pitches(t), p0);
});
test('sections exportables séparément ; moveIn', () => {
  assert.equal(songSectionTabs(song(), tabs).length, 2);
  assert.deepEqual(moveIn([1, 2, 3], 0, 2), [2, 3, 1]); assert.deepEqual(moveIn([1, 2], 5, 0), [1, 2]);
});
test('diff de tablatures : mesures modifiées, notes ajoutées/retirées', () => {
  assert.ok(diffTabs(A, JSON.parse(JSON.stringify(A))).identical);
  const C = JSON.parse(JSON.stringify(A));
  const n = C.measures[1].beats.find((b) => b.notes.length).notes[0]; n.f += 2;
  C.measures[0].beats[1].notes = []; C.measures[0].beats[1].rest = true;
  const d = diffTabs(A, C);
  assert.equal(d.identical, false); assert.equal(d.measures[0].status, 'changed'); assert.ok(d.summary.notesRemoved >= 1 && d.summary.notesChanged >= 1);
  const D = JSON.parse(JSON.stringify(A)); D.measures.pop();
  assert.equal(diffTabs(A, D).measures.at(-1).status, 'removed');
  assert.equal(diffTabs(null, A).missing, 'a');
});
test('diff de paramètres et de morceaux', () => {
  assert.deepEqual(diffFields({ title: 'x', bpm: 100, tags: ['a'] }, { title: 'x', bpm: 120, tags: ['a'] }).map((f) => f.key), ['bpm']);
  const a = song(), b = song(); b.sections[1].repeat = 3;
  const d = diffSongs(a, b); assert.equal(d.identical, false); assert.equal(d.added.length, 1); assert.equal(d.removed.length, 1);
});
