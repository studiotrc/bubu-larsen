import test from 'node:test';
import assert from 'node:assert/strict';
import { MODULATORS, ModMatrix } from '../../app/js/noise/mod.js';
import { diffRms } from './helpers/dsp.mjs';

const run = (type, over = {}, secs = 8, ctx = { bpm: 120, level: 0.3 }) => {
  const m = MODULATORS[type].create(48000, 3); for (const [k, v] of Object.entries(over)) m.set(k, v);
  const out = new Float32Array(Math.round(secs * 48000 / 32)); for (let i = 0; i < out.length; i++) out[i] = m.tick(32, { ...ctx, level: 0.3 * (0.5 + 0.5 * Math.sin(i / 300)) }); return out;
};
for (const [type, def] of Object.entries(MODULATORS)) test(`modulateur ${def.label} : borné, déterministe, chaque paramètre agit`, () => {
  const a = run(type), b = run(type); assert.equal(diffRms(a, b), 0);
  for (const v of a) assert.ok(Number.isFinite(v) && v >= -1.0001 && v <= 1.0001);
  for (const d of def.params) {
    const base = d.id === 'div' ? { mode: 1 } : d.id === 'chaos' ? { mode: 2 } : (type === 'lfo' && d.id === 'smooth') ? { shape: 3 } : {}; const lo = run(type, { ...base, [d.id]: d.min }), hi = run(type, { ...base, [d.id]: d.max });
    assert.ok(diffRms(lo, hi) > 1e-4, `${def.label} : « ${d.id} » ne change rien`);
  }
});
test('synchro tempo : LFO 1/4 à 120 BPM = 2 Hz', () => {
  const o = run('lfo', { mode: 1, div: 2, shape: 0 }, 4); let z = 0; for (let i = 1; i < o.length; i++) if (o[i - 1] < 0 && o[i] >= 0) z++;
  assert.ok(Math.abs(z - 8) <= 1, `${z} passages`);
});
test('mode chaotique : la vitesse varie réellement (périodes irrégulières)', () => {
  const o = run('lfo', { mode: 2, rate: 2, chaos: 1 }, 12); const per = []; let last = -1;
  for (let i = 1; i < o.length; i++) if (o[i - 1] < 0 && o[i] >= 0) { if (last >= 0) per.push(i - last); last = i; }
  assert.ok(Math.max(...per) / Math.min(...per) > 1.3, `périodes ${per.slice(0, 8)}`);
});
test('matrice : une source pilote plusieurs cibles, les offsets s’additionnent', () => {
  const mx = new ModMatrix(48000); mx.addSource('a', 'lfo', { rate: 5 }); mx.addSource('b', 'steps', { rate: 5 });
  mx.route('a', 0, 'cutoff', 0.5); mx.route('a', 1, 'drive', -0.3); mx.route('b', 0, 'cutoff', 0.2);
  const o = mx.offsets(512, { bpm: 120 }); assert.equal(o.size, 2); assert.ok(Math.abs(o.get('0:cutoff')) <= 0.7 + 1e-9);
  mx.unroute('a', 1, 'drive'); assert.equal(mx.offsets(512, {}).size, 1); mx.removeSource('b'); assert.equal(mx.routes.length, 1);
});
