import test from 'node:test';
import assert from 'node:assert/strict';
import { randomize, randomState, checkState, AMOUNTS } from '../../app/js/noise/randomize.js';
import { mutate, planMutation, MUTATION_FAMILIES, MUTATION_LEVELS, lineagePath, lineageChildren } from '../../app/js/noise/mutation.js';
import { Engine } from '../../app/js/noise/engine.js';
import { FACTORY_PRESETS } from '../../app/js/noise/presets.js';
import { rms, peak, sine, testSignal, specDistance, diffRms, SR } from './helpers/dsp.mjs';

test('randomize : reproductible avec la même graine, différent avec une autre', () => {
  const a = randomize(null, { amount: 'medium', seed: 5 }), b = randomize(null, { amount: 'medium', seed: 5 }), c = randomize(null, { amount: 'medium', seed: 6 });
  assert.deepEqual(a.state, b.state); assert.notDeepEqual(a.state.chain.map((f) => f.type), c.state.chain.map((f) => f.type));
});
test('randomize 3 intensités × 12 graines : jamais de silence, jamais d’écrêtage, niveau calibré', () => {
  for (const amount of ['low', 'medium', 'extreme']) for (let s = 1; s <= 12; s++) {
    const prev = FACTORY_PRESETS[s % 20].build(); const r = randomize(prev, { amount, seed: s * 31 });
    assert.ok(!r.failed, `${amount}/${s} : échec`); const e = Engine.fromJSON(r.state, SR); const o = e.render(2); const db = 20 * Math.log10(rms(o.L.slice(SR / 2)) + 1e-12);
    assert.ok(db > -45, `${amount}/${s} : trop faible ${db.toFixed(1)}`); assert.ok(peak(o.L) <= 10 ** (-1 / 20) + 1e-6); assert.equal(e.limiter.clipped, 0); assert.ok(!e.meters().panicked);
  }
});
test('randomize : les intensités ont des profils différents (nombre de modules)', () => {
  const avg = (amount) => { let n = 0; for (let s = 1; s <= 20; s++) n += randomState(null, { amount, seed: s }).chain.length; return n / 20; };
  assert.ok(avg('low') < avg('medium') && avg('medium') < avg('extreme'));
});
test('verrous : source, module et réglage verrouillés restent identiques', () => {
  const prev = FACTORY_PRESETS[0].build(); const locks = new Set(['src1', 'fx1', 'fx2:mix', 'master', 'mods', 'macros']);
  const r = randomize(prev, { amount: 'extreme', seed: 9, locks }).state;
  assert.deepEqual(r.sources.find((s) => s.id === 'src1'), prev.sources.find((s) => s.id === 'src1')); assert.deepEqual(r.chain.find((f) => f.id === 'fx1'), prev.chain.find((f) => f.id === 'fx1'));
  assert.deepEqual(r.master, prev.master); assert.deepEqual(r.mods, prev.mods);
  const lowR = randomState(prev, { amount: 'low', seed: 3, locks: new Set(['fx2:mix']) }); assert.equal(lowR.chain[1].params.mix, prev.chain[1].params.mix);
  const lockedStructure = randomState(prev, { amount: 'extreme', seed: 4, locks: new Set(['structure']) }); assert.deepEqual(lockedStructure.chain.map((f) => f.type), prev.chain.map((f) => f.type));
});
test('Mutation Matrix : 7 familles × 4 intensités, résultat audible, normalisé, non silencieux', () => {
  const input = { ...testSignal(1.2), sr: SR };
  for (const family of Object.keys(MUTATION_FAMILIES)) for (const level of Object.keys(MUTATION_LEVELS)) {
    const m = mutate(input, { family, level, seed: 3 }); assert.ok(rms(m.L) > 3e-3, `${family}/${level} silencieux`); assert.ok(peak(m.L) <= 10 ** (-1 / 20) + 1e-6 && peak(m.R) <= 10 ** (-1 / 20) + 1e-6);
    assert.ok(m.node.plan.length >= 1); assert.equal(m.node.family, family);
  }
});
test('Mutation Matrix : EXTREME s’écarte plus de l’original que LOW (moyenne sur 7 familles)', () => {
  const input = { ...testSignal(1.2), sr: SR }; let lo = 0, hi = 0;
  for (const family of Object.keys(MUTATION_FAMILIES)) { const a = mutate(input, { family, level: 'LOW', seed: 2 }), b = mutate(input, { family, level: 'EXTREME', seed: 2 }); lo += specDistance(input.L, a.L.slice(0, input.L.length)); hi += specDistance(input.L, b.L.slice(0, input.L.length)); }
  assert.ok(hi > lo, `${hi} <= ${lo}`);
});
test('lignée : une mutation devient la source d’une autre ; chemin et enfants cohérents', () => {
  const input = { ...testSignal(0.8), sr: SR }; const a = mutate(input, { family: 'FUZZ', level: 'MED', seed: 1 }); const b = mutate(a, { family: 'GRAIN', level: 'HIGH', seed: 2, parent: a.node.id }); const c = mutate(b, { family: 'RESONANCE', level: 'LOW', seed: 3, parent: b.node.id });
  const nodes = [a.node, b.node, c.node]; assert.deepEqual(lineagePath(nodes, c.node.id).map((n) => n.family), ['FUZZ', 'GRAIN', 'RESONANCE']); assert.equal(lineageChildren(nodes, a.node.id).length, 1);
  assert.ok(rms(c.L) > 3e-3);
});
test('plan de mutation reproductible', () => assert.deepEqual(planMutation({ family: 'FUZZ', level: 'HIGH', seed: 4 }), planMutation({ family: 'FUZZ', level: 'HIGH', seed: 4 })));
