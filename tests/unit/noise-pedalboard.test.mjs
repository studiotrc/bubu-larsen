import test from 'node:test';
import assert from 'node:assert/strict';
import { randomPedalboard, PEDAL_STYLES, pedalRank } from '../../app/js/noise/pedalboard.js';
import { Engine } from '../../app/js/noise/engine.js';
import { EFFECTS } from '../../app/js/noise/registry.js';

const base = () => { const e = new Engine(48000); e.addSource('pink', { level: -18 }); e.addSource('metal', { level: -22 }); return e.toJSON(); };
const rms = (o) => Math.sqrt(o.L.reduce((s, v) => s + v * v, 0) / o.L.length);

test('chaque style produit une chaîne audible, ordonnée comme un pédalier, taille respectée, sources conservées', () => {
  for (const style of Object.keys(PEDAL_STYLES)) for (const size of [2, 4, 7]) {
    const r = randomPedalboard(base(), { style, size, seed: 11 + size });
    assert.ok(!r.failed, `${style}/${size}`); assert.equal(r.state.chain.length, size); assert.equal(r.state.sources.length, 2);
    const ranks = r.state.chain.map((f) => pedalRank(f.type)); assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b), `ordre ${style}`);
    const o = Engine.fromJSON(r.state, 48000).render(1.5); assert.ok(rms(o) > 1e-4); assert.ok(o.L.every(Number.isFinite));
  }
});
test('graine : reproductible ; graines différentes : chaînes différentes', () => {
  const a = randomPedalboard(base(), { style: 'drone', size: 4, seed: 5 }), b = randomPedalboard(base(), { style: 'drone', size: 4, seed: 5 }), c = randomPedalboard(base(), { style: 'drone', size: 4, seed: 6 });
  assert.equal(JSON.stringify(a.state.chain), JSON.stringify(b.state.chain)); assert.notEqual(JSON.stringify(a.state.chain), JSON.stringify(c.state.chain));
});
test('verrous : un module verrouillé est conservé tel quel', () => {
  const e = new Engine(48000); e.addSource('pink', { level: -18 }); const id = e.addFx('bitcrusher', {}); const st = e.toJSON();
  const r = randomPedalboard(st, { style: 'industrial', size: 4, seed: 3, locks: new Set([id]) });
  assert.ok(r.state.chain.some((f) => f.id === id && f.type === 'bitcrusher')); assert.equal(r.state.chain.length, 4);
});
test('les styles favorisent bien leurs familles', () => {
  const fam = (style) => { const n = {}; for (let s = 1; s <= 12; s++) for (const f of randomPedalboard(base(), { style, size: 5, seed: s }).state.chain) n[EFFECTS[f.type].family] = (n[EFFECTS[f.type].family] || 0) + 1; return n; };
  const d = fam('destroy'), r = fam('drone');
  assert.ok((d.fuzz || 0) > (r.fuzz || 0)); assert.ok((r.time || 0) > (d.time || 0));
});
