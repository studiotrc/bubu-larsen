import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../../app/js/tab/model.js';

test('durées : description et découpage', () => {
  assert.deepEqual(T.describeDur(48), { base: 'q', dots: 0, tuplet: null });
  assert.deepEqual(T.describeDur(36), { base: 'e', dots: 1, tuplet: null });
  assert.deepEqual(T.describeDur(16), { base: 'e', dots: 0, tuplet: 3 });
  assert.equal(T.describeDur(7), null);
  assert.deepEqual(T.splitDur(60), [48, 12]);
  assert.equal(T.splitDur(192 - 24).reduce((a, b) => a + b, 0), 168);
});

test('création : chaque mesure est pleine de silences', () => {
  const tab = T.createTab({ measures: 3 });
  assert.equal(tab.measures.length, 3);
  for (const m of tab.measures) assert.equal(T.measureUsed(m), 192);
  assert.equal(tab.measures[0].beats.length, 8);
  const odd = T.createTab({ timeSig: [7, 8], measures: 1 });
  assert.equal(T.measureUsed(odd.measures[0]), 168);
  assert.deepEqual(T.validateTab(tab), []);
});

test('saisie : note, accord, remplacement, suppression', () => {
  const tab = T.createTab({ measures: 1 });
  T.setNote(tab, 0, 0, 0, 5);
  T.setNote(tab, 0, 0, 1, 7);
  T.setNote(tab, 0, 0, 0, 3);
  const b = tab.measures[0].beats[0];
  assert.equal(b.rest, undefined);
  assert.deepEqual(b.notes.map((n) => [n.s, n.f]), [[0, 3], [1, 7]]);
  T.removeNote(tab, 0, 0, 0); T.removeNote(tab, 0, 0, 1);
  assert.equal(b.rest, true);
  assert.throws(() => T.setNote(tab, 0, 0, 9, 1));
  assert.throws(() => T.setNote(tab, 0, 0, 0, 40));
});

test('durée d’un beat : la mesure reste équilibrée', () => {
  const tab = T.createTab({ measures: 1 });
  assert.ok(T.setBeatDur(tab, 0, 0, 96)); // blanche : avale 3 croches suivantes
  const m = tab.measures[0];
  assert.equal(T.measureUsed(m), 192);
  assert.equal(m.beats[0].dur, 96);
  assert.ok(T.setBeatDur(tab, 0, 0, 12)); // rétrécir : un silence comble
  assert.equal(T.measureUsed(m), 192);
  assert.equal(T.setBeatDur(tab, 0, 0, 13), false);
  T.insertBeat(tab, 0, 1, 24);
  assert.ok(T.measureUsed(m) <= 192);
  assert.deepEqual(T.validateTab(tab).filter((x) => x.level === 'error'), []);
});

test('mesures : duplication, déplacement, suppression, sections', () => {
  const tab = T.createTab({ measures: 3 });
  T.setNote(tab, 0, 0, 0, 5);
  T.setSection(tab, 'Intro', 0, 1);
  const c = T.duplicateMeasure(tab, 0);
  assert.equal(tab.measures.length, 4);
  assert.equal(tab.measures[1].beats[0].notes[0].f, 5);
  assert.notEqual(c.id, tab.measures[0].id);
  assert.deepEqual([tab.sections[0].from, tab.sections[0].to], [0, 2]);
  T.moveMeasure(tab, 1, 3);
  T.deleteMeasure(tab, 0);
  assert.equal(tab.measures.length, 3);
  const clip = T.cloneMeasure(tab.measures[2]);
  T.pasteMeasure(tab, 0, clip);
  assert.equal(tab.measures.length, 3);
  const sub = T.slice(tab, 1, 2);
  assert.equal(sub.measures.length, 2);
});

test('répétitions : ordre de lecture, passages, alternatives de fin', () => {
  const tab = T.createTab({ measures: 4 });
  tab.measures[1].repeatStart = true; tab.measures[2].repeatEnd = 3;
  assert.deepEqual(T.playOrder(tab).map((x) => x.mi), [0, 1, 2, 1, 2, 1, 2, 3]);
  const v = T.createTab({ measures: 4 });
  v.measures[0].repeatStart = true; v.measures[1].ending = 1; v.measures[1].repeatEnd = 2; v.measures[2].ending = 2;
  assert.deepEqual(T.playOrder(v).map((x) => x.mi), [0, 1, 0, 2, 3]);
  assert.equal(T.barsPlayed(tab), 8);
});

test('chronologie : tempo, changement de tempo, vitesse', () => {
  const tab = T.createTab({ measures: 2, tempo: 120 });
  const tl = T.timeline(tab);
  assert.ok(Math.abs(tl.total - 4) < 1e-9); // 2 mesures de 4 noires à 120 BPM
  assert.ok(Math.abs(T.timeline(tab, { speed: 0.5 }).total - 8) < 1e-9);
  tab.measures[1].tempo = 60;
  assert.ok(Math.abs(T.timeline(tab).total - 6) < 1e-9);
  assert.equal(tl.beats.length, 16);
  assert.ok(Math.abs(tl.beats[8].t0 - 2) < 1e-9);
});

test('hauteurs : capo, harmoniques, accordage', () => {
  const tab = T.createTab({});
  assert.equal(T.notePitch(tab, { s: 0, f: 0 }), 40);
  assert.equal(T.notePitch(tab, { s: 5, f: 3 }), 67);
  assert.equal(T.notePitch(tab, { s: 0, f: 12, harm: 'nat' }), 52);
  assert.equal(T.notePitch(tab, { s: 0, f: 7, harm: 'nat' }), 59);
  assert.equal(T.notePitch(tab, { s: 0, f: 5, harm: 'art' }), 57);
  tab.capo = 2;
  assert.equal(T.notePitch(tab, { s: 0, f: 0 }), 42);
  assert.equal(T.midiNote(40), 'E2');
});

test('accordage : changer sans perdre le travail, ajouter une corde grave', () => {
  const tab = T.createTab({ measures: 1 });
  T.setNote(tab, 0, 0, 0, 5); T.setNote(tab, 0, 0, 1, 7);
  // drop D en gardant les cases, puis en gardant les hauteurs
  const t2 = JSON.parse(JSON.stringify(tab));
  assert.equal(T.setTuning(t2, [38, 45, 50, 55, 59, 64], { mode: 'frets' }), 0);
  assert.equal(t2.measures[0].beats[0].notes[0].f, 5);
  const t3 = JSON.parse(JSON.stringify(tab));
  T.setTuning(t3, [38, 45, 50, 55, 59, 64], { mode: 'pitches' });
  assert.equal(T.notePitch(t3, t3.measures[0].beats[0].notes[0]), 45); // même hauteur qu'avant (E2+5)
  // 7 cordes : indices décalés, rien de perdu
  const t4 = JSON.parse(JSON.stringify(tab));
  assert.equal(T.setTuning(t4, T.STANDARD[7]), 0);
  assert.deepEqual(t4.measures[0].beats[0].notes.map((n) => n.s), [1, 2]);
  // retour à 4 cordes : les notes des cordes aiguës sont perdues et comptées
  const t5 = JSON.parse(JSON.stringify(tab));
  assert.ok(T.setTuning(t5, T.STANDARD[4]) >= 0);
});

test('transposition et normalisation', () => {
  const tab = T.createTab({ measures: 1 });
  T.setNote(tab, 0, 0, 0, 22);
  assert.equal(T.transpose(tab, 5).ok, false);
  assert.equal(T.transpose(tab, -2).ok, true);
  assert.equal(tab.measures[0].beats[0].notes[0].f, 20);
  const broken = { tuning: T.STANDARD[6], measures: [{ beats: [{ dur: 48, notes: [{ s: 0, f: 3 }, { s: 9, f: 1 }] }] }] };
  const fixes = T.normalizeTab(broken);
  assert.ok(fixes >= 2);
  assert.equal(T.measureUsed(broken.measures[0]), 192);
  assert.deepEqual(T.validateTab(broken), []);
  assert.equal(T.isEmptyTab(T.createTab({})), true);
});
