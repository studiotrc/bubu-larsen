import test from 'node:test';
import assert from 'node:assert/strict';
import { GRAIN_FX } from '../../app/js/noise/granular.js';
import { DRONE_FX } from '../../app/js/noise/drone.js';
import { assertDefinition, testSignal, renderNode, rms, peak, sine } from './helpers/dsp.mjs';

const inp = testSignal(2.5);
for (const def of [...Object.values(GRAIN_FX), ...Object.values(DRONE_FX)]) test(`${def.label} : borné, déterministe, chaque paramètre agit`, () => assertDefinition(def, { input: inp, seconds: 2.5 }));
test('Granular Destroyer figé : le son continue après la coupure de l’entrée', () => {
  const a = sine(200, 3, 48000, 0.5); for (let i = 48000; i < a.L.length; i++) a.L[i] = a.R[i] = 0;
  const o = renderNode(GRAIN_FX.granulardestroyer.create(48000, 1), { input: a, seconds: 3, params: { mix: 1, freeze: 0 }, paramsAt: (n, t) => { if (t > 0.8) n.set('freeze', 1); } });
  assert.ok(rms(o.L.slice(120000, 144000)) > 0.01);
  const o2 = renderNode(GRAIN_FX.granulardestroyer.create(48000, 1), { input: a, seconds: 3, params: { mix: 1, freeze: 0 } });
  assert.ok(rms(o2.L.slice(120000, 144000)) < 0.005, 'sans freeze : silence après la fin de l’entrée');
});
test('Granular Destroyer, réglages extrêmes : jamais de dépassement', () => {
  const o = renderNode(GRAIN_FX.granulardestroyer.create(48000, 2), { input: sine(100, 3, 48000, 0.9), seconds: 3, params: { density: 80, size: 500, destroy: 1, mix: 1, spray: 12 } });
  assert.ok(peak(o.L) < 3 && Number.isFinite(rms(o.L)));
});
test('Infinite Drone : niveau stable sur 12 s, ne s’éteint pas, ne grossit pas', () => {
  const a = sine(110, 12, 48000, 0.3); for (let i = 48000; i < a.L.length; i++) a.L[i] = a.R[i] = 0;
  const o = renderNode(DRONE_FX.infinitedrone.create(48000, 1), { input: a, seconds: 12, params: { mix: 1, hold: 1 } });
  const r = [3, 6, 11].map((t) => rms(o.L.slice(t * 48000, (t + 1) * 48000)));
  assert.ok(r[0] > 0.01 && r[2] > r[0] * 0.5 && r[2] < r[0] * 2 && peak(o.L) < 1.01, `${r}`);
});
