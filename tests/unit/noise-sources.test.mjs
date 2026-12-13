import test from 'node:test';
import assert from 'node:assert/strict';
import { SOURCES } from '../../app/js/noise/sources.js';
import { assertDefinition, renderNode, rms, peak } from './helpers/dsp.mjs';

test('16 sources déclarées', () => assert.equal(Object.keys(SOURCES).length, 16));
for (const def of Object.values(SOURCES)) {
  test(`source ${def.label} : bornée, déterministe, chaque paramètre agit`, () => assertDefinition(def, { isSource: true, seconds: 1.2 }));
  test(`source ${def.label} : niveau par défaut utilisable (−40…−6 dBFS RMS) et reset sans NaN`, () => {
    const n = def.create(48000, 5); const o = renderNode(n, { seconds: 1.5 });
    const r = rms(o.L); assert.ok(r > 0.01 && r < 0.5, `rms ${r}`); assert.ok(peak(o.L) < 4);
    n.reset?.(); const o2 = renderNode(n, { seconds: 0.3 }); assert.ok(Number.isFinite(rms(o2.L)));
  });
}
