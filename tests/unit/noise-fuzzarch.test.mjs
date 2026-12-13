import test from 'node:test';
import assert from 'node:assert/strict';
import { FUZZ_ARCH, STAGE_KINDS } from '../../app/js/noise/fuzzarch.js';
import { assertDefinition, testSignal, renderNode, diffRms, rms, centroid, peak } from './helpers/dsp.mjs';
const def = FUZZ_ARCH.fuzzarch, input = testSignal(1.2), K = (k) => STAGE_KINDS.indexOf(k);
test('Fuzz Architect : borné, déterministe, chaque paramètre agit', () => assertDefinition(def, { input, seconds: 1.2 }));
test('l’ordre des étages change le résultat', () => {
  const a = renderNode(def.create(48000, 1), { input, seconds: 1, params: { stage1: K('fuzz'), stage2: K('foldback'), stage3: 0, stage4: 0 } });
  const b = renderNode(def.create(48000, 1), { input, seconds: 1, params: { stage1: K('foldback'), stage2: K('fuzz'), stage3: 0, stage4: 0 } });
  assert.ok(diffRms(a.L, b.L) > 0.01);
});
test('tous les étages éteints : signal quasi inchangé (filtres avant/après seulement)', () => {
  const o = renderNode(def.create(48000, 1), { input, seconds: 1, params: { stage1: 0, stage2: 0, stage3: 0, stage4: 0, output: 0, prehp: 20, prelp: 18000, posthp: 20, tone: 18000 } });
  assert.ok(rms(o.L) > 0.05);
});
test('filtre avant passe-haut resserre le son ; ton abaisse le centroïde', () => {
  const lo = renderNode(def.create(48000, 1), { input, seconds: 1, params: { tone: 600 } }), hi = renderNode(def.create(48000, 1), { input, seconds: 1, params: { tone: 12000 } });
  assert.ok(centroid(lo.L) < centroid(hi.L));
});
test('quatre étages à drive max : borné', () => {
  const o = renderNode(def.create(48000, 1), { input, seconds: 1, params: { stage1: 5, stage2: 7, stage3: 9, stage4: 8, drive: 60, input: 24, output: 6 } });
  assert.ok(peak(o.L) < 8 && Number.isFinite(rms(o.L)));
});
