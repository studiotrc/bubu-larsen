import test from 'node:test';
import assert from 'node:assert/strict';
import { filterRiffs, defaultFilters, activeCount, allTags, matchesText } from '../../app/js/lib/riffFilter.js';

const NOW = Date.UTC(2026, 11, 5);
const D = 86400000;
const R = [
  { id: 'a', title: 'Abîme', tags: ['crust', 'rapide'], bpm: 190, keyRoot: 4, tuning: 'standard', space: 'monastr', favorite: true, takes: ['x'], tabId: 't1', updatedAt: NOW - 0.5 * D, createdAt: 1, notes: 'd-beat', chords: 'E5 G5', tab: '' },
  { id: 'b', title: 'Marée noire', tags: ['doom', 'lent'], bpm: 55, keyRoot: 0, tuning: 'dropC', space: 'monastr', favorite: false, takes: [], tabId: null, updatedAt: NOW - 3 * D, createdAt: 2, notes: '', chords: 'C5 Db5', tab: 'e|--0--|' },
  { id: 'c', title: 'Éclat de rouille', tags: ['Doom'], bpm: null, keyRoot: null, tuning: 'dropC', space: 'plastmassa', favorite: false, takes: ['y', 'z'], tabId: null, updatedAt: NOW - 40 * D, createdAt: 3, notes: 'noise', chords: '', tab: '' },
];
const f = (over) => ({ ...defaultFilters(), ...over });
const ids = (over) => filterRiffs(R, f(over), { now: NOW }).map((r) => r.id).join('');

test('filtres : espace, favoris, accordage, tag (insensible à la casse), tonalité, tempo, période, TAB, audio', () => {
  assert.equal(ids({}), 'abc');
  assert.equal(ids({ space: 'monastr' }), 'ab');
  assert.equal(ids({ fav: true }), 'a');
  assert.equal(ids({ tuning: 'dropC' }), 'bc');
  assert.equal(ids({ tag: 'doom' }), 'bc');
  assert.equal(ids({ tag: 'DOOM' }), 'bc');
  assert.equal(ids({ keyRoot: '4' }), 'a');
  assert.equal(ids({ keyRoot: '0' }), 'b', 'tonique 0 (Do) ne doit pas être confondue avec « aucune »');
  assert.equal(ids({ bpmMin: '100' }), 'a');
  assert.equal(ids({ bpmMax: '100' }), 'b', 'sans tempo : exclu dès qu’une borne est posée');
  assert.equal(ids({ bpmMin: '50', bpmMax: '200' }), 'ab');
  assert.equal(ids({ period: '1' }), 'a');
  assert.equal(ids({ period: '7' }), 'ab');
  assert.equal(ids({ period: '30' }), 'ab');
  assert.equal(ids({ hasTab: true }), 'ab', 'TAB éditable ou texte libre');
  assert.equal(ids({ hasAudio: true }), 'ac');
  assert.equal(ids({ hasAudio: true, tag: 'doom' }), 'c', 'les filtres se combinent (ET)');
});

test('recherche : accents ignorés, tous les mots requis, tags / notes / accords / texte de TAB', () => {
  assert.equal(ids({ q: 'abime' }), 'a');
  assert.equal(ids({ q: 'eclat rouille' }), 'c');
  assert.equal(ids({ q: 'ECLAT absent' }), '');
  assert.equal(ids({ q: 'd-beat' }), 'a');
  assert.equal(ids({ q: 'db5' }), 'b');
  assert.equal(ids({ q: 'e|--0' }), 'b');
  assert.equal(ids({ q: '   ' }), 'abc');
  assert.ok(matchesText(R[0], 'crust rapide'));
});

test('tri et utilitaires', () => {
  const order = (sort) => filterRiffs(R, f({ sort }), { now: NOW }).map((r) => r.id).join('');
  assert.equal(order('recent'), 'abc'); assert.equal(order('created'), 'abc');
  assert.equal(order('title'), 'acb', 'Abîme, Éclat, Marée (accents ignorés au tri)');
  assert.equal(order('bpm'), 'bac', 'sans tempo en dernier');
  assert.deepEqual(allTags(R), ['crust', 'doom', 'lent', 'rapide'], 'doom / Doom fusionnés');
  assert.deepEqual(allTags([{ tags: ['Doom'] }, { tags: ['doom'] }]), allTags([{ tags: ['doom'] }, { tags: ['Doom'] }]), 'forme affichée indépendante de l’ordre');
  assert.deepEqual(allTags([{ tags: ['Doom'] }, { tags: ['Doom'] }, { tags: ['doom'] }]), ['Doom'], 'la forme la plus fréquente gagne');
  assert.equal(activeCount(defaultFilters()), 0);
  assert.equal(activeCount(f({ fav: true, tag: 'x', bpmMin: '10', sort: 'bpm' })), 3, 'le tri ne compte pas comme un filtre');
});
