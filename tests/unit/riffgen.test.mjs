import test from 'node:test';
import assert from 'node:assert/strict';
import { generateRiff, RIFF_STYLES, RIFF_TUNINGS, planRiff, chordChoices, styleById, prng } from '../../app/js/tab/riffgen.js';
import { validateTab, notePitch, measureCapacity } from '../../app/js/tab/model.js';
import { noteEvents } from '../../app/js/tab/events.js';
import { toText, toMidi } from '../../app/js/tab/export.js';
import { toMusicXML } from '../../app/js/tab/musicxml.js';

test('les 4 styles de MonastR (crust, sludge, doom, post-metal), rien d’autre', () => {
  assert.deepEqual(RIFF_STYLES.map((s) => s.id), ['crust', 'sludge', 'doom', 'postmetal']);
});
test('chaque style produit une tablature valide, complète et audible, dans tous les accordages proposés, sur 2, 4 et 8 mesures', () => {
  for (const style of RIFF_STYLES.map((s) => s.id)) for (const tuning of RIFF_TUNINGS) for (const bars of [2, 4, 8]) for (const seed of [1, 7, 42]) {
    const tab = generateRiff({ style, tuning, bars, seed });
    assert.equal(validateTab(tab).length, 0, `${style}/${tuning}/${bars}/${seed}`);
    assert.equal(tab.measures.length, bars);
    tab.measures.forEach((m, i) => assert.equal(m.beats.reduce((s, b) => s + b.dur, 0), measureCapacity(tab, i)));
    assert.ok(tab.measures.every((m) => m.beats.some((b) => b.notes.length)), `mesure vide : ${style}/${tuning}/${bars}/${seed}`);
    assert.ok(noteEvents(tab).events.length >= 2, `sans notes : ${style}`);
    for (const m of tab.measures) for (const b of m.beats) for (const n of b.notes) assert.ok(n.f >= 0 && n.f <= 15, `case ${n.f} injouable`);
  }
});
test('même graine = même riff ; graine différente = riff différent', () => {
  const strip = (t) => JSON.stringify(t.measures.map((m) => m.beats));
  const a = generateRiff({ style: 'crust', seed: 5, bars: 4 }), b = generateRiff({ style: 'crust', seed: 5, bars: 4 });
  assert.equal(strip(a), strip(b));
  const many = new Set([1, 2, 3, 4, 5, 6].map((seed) => strip(generateRiff({ style: 'sludge', seed, bars: 4 }))));
  assert.ok(many.size >= 4, 'les graines donnent des riffs variés');
});
test('tout part de la corde grave à vide : la tonique est la corde la plus grave, toutes les notes sont dans le mineur naturel, avec le demi-ton (b2) et la quinte diminuée (b5) réservés au sludge et au doom', () => {
  for (const style of ['crust', 'sludge', 'doom', 'postmetal']) for (const tuning of ['standard', 'dropC', 'bStd']) for (const seed of [1, 2, 3, 4, 5, 6]) {
    const tab = generateRiff({ style, tuning, bars: 4, seed });
    const tonic = tab.tuning[0] % 12;
    const allowed = new Set([0, 2, 3, 5, 7, 8, 10, ...(style === 'sludge' || style === 'doom' ? [1, 6] : [])]);
    for (const m of tab.measures) for (const b of m.beats) for (const n of b.notes) {
      const iv = (((notePitch(tab, n) - tonic) % 12) + 12) % 12;
      assert.ok(allowed.has(iv), `${style}/${tuning}/${seed} : intervalle ${iv} hors du langage du style`);
    }
    const first = tab.measures[0].beats.find((x) => x.notes.length);
    assert.ok(first.notes.some((n) => n.s === 0 && n.f === 0) || first.notes.some((n) => (notePitch(tab, n) - tab.tuning[0]) % 12 === 0), 'le riff démarre sur la tonique');
  }
});
test('les accords sont des quintes justes sur la corde grave (fondamentale, quinte, octave), jouables d’une seule forme', () => {
  for (const tuning of ['standard', 'dropD', 'dropC', 'bStd']) for (const style of ['crust', 'sludge', 'doom']) {
    const tab = generateRiff({ style, tuning, bars: 4, seed: 3 });
    for (const m of tab.measures) for (const b of m.beats) if (b.notes.length >= 2 && b.notes.some((n) => n.s === 0)) {
      const ps = b.notes.map((n) => notePitch(tab, n)).sort((x, y) => x - y);
      assert.equal(ps[1] - ps[0], 7, 'quinte juste'); if (ps[2] != null) assert.equal(ps[2] - ps[0], 12, 'octave');
      const frets = b.notes.map((n) => n.f); assert.ok(Math.max(...frets) - Math.min(...frets) <= 4, 'une seule forme de main');
    }
  }
});
test('chaque style a son tempo et sa texture : crust rapide, doom lent ; le sludge alterne accords et corde à vide étouffée ; le post-metal fait sonner une corde aiguë', () => {
  const t = (style) => generateRiff({ style, bars: 4, seed: 1 }).tempo;
  assert.ok(t('crust') >= 150 && t('doom') <= 62 && t('sludge') >= 64 && t('sludge') <= 80);
  const sl = generateRiff({ style: 'sludge', tuning: 'dropC', bars: 4, seed: 2 });
  assert.ok(sl.measures.some((m) => m.beats.some((b) => b.notes.length === 1 && b.notes[0].pm && b.notes[0].s === 0 && b.notes[0].f === 0)), 'corde à vide en P.M.');
  const pm = generateRiff({ style: 'postmetal', tuning: 'dropC', bars: 4, seed: 1, texture: 'arpege' });
  assert.ok(pm.measures[0].beats.some((b) => b.notes.some((n) => n.s >= 3)), 'arpège jusqu’aux cordes aiguës');
});
test('assistance accords : la progression se remplace mesure par mesure, le reste du riff ne bouge pas', () => {
  const plan = planRiff({ style: 'crust', bars: 4, seed: 4 });
  const a = generateRiff({ style: 'crust', bars: 4, seed: 4 });
  const choices = chordChoices('crust', plan.progression[1]);
  assert.ok(choices.length >= 4 && choices.every((c) => styleById('crust').palette.includes(c)));
  const prog = [...plan.progression]; prog[1] = choices[0];
  const b = generateRiff({ style: 'crust', bars: 4, seed: 4, progression: prog, texture: plan.texture });
  assert.equal(JSON.stringify(a.measures[0].beats), JSON.stringify(b.measures[0].beats));
  assert.notEqual(JSON.stringify(a.measures[1].beats), JSON.stringify(b.measures[1].beats));
  assert.equal(b.measures[1].beats.find((x) => x.notes.length).notes.find((n) => n.s === 0)?.f ?? choices[0], choices[0]);
});
test('le riff se laisse exporter en texte, MIDI et MusicXML', () => {
  const tab = generateRiff({ style: 'sludge', seed: 9, bars: 2 });
  assert.match(toText(tab), /\|/); assert.ok(toMidi(tab).bytes.length > 40); assert.match(toMusicXML(tab).xml, /<score-partwise/);
});
test('prng déterministe', () => { const r = prng(3), s = prng(3); assert.equal(r(), s()); });
