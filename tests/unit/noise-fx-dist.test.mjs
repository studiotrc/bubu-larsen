import test from 'node:test';
import assert from 'node:assert/strict';
import { DIST_FX, DEGRADE_FX } from '../../app/js/noise/fx-dist.js';
import { assertDefinition, testSignal, renderNode, rms, diffRms, specDistance, peak } from './helpers/dsp.mjs';

const input = testSignal(1.2);
// paramètres dont l'effet n'est audible que sous certaines conditions : documentés ici, jamais ignorés en silence
const SKIP = {
  hardclip: {}, asym: {}, softclip: {}, saturation: {}, heavy: {}, overdrive: {}, fuzz: {}, foldback: {}, waveshaper: {},
};
for (const [id, def] of Object.entries({ ...DIST_FX, ...DEGRADE_FX })) {
  test(`effet ${def.label} : sortie bornée, déterministe, chaque paramètre change le son`, () => {
    assertDefinition(def, { input, seconds: 1.2, skip: SKIP[id] || {} });
  });
}
test('chaque effet modifie réellement le signal par rapport au signal sec', () => {
  for (const def of [...Object.values(DIST_FX), ...Object.values(DEGRADE_FX)]) {
    const out = renderNode(def.create(48000, 3), { input, seconds: 1.2, params: def.intensity(0.8) });
    assert.ok(diffRms(out.L, input.L.subarray(0, out.L.length)) > 0.003, `${def.label} : sortie identique à l'entrée`);
  }
});
test('les effets de distorsion durcissent le timbre quand le drive monte', () => {
  for (const id of ['hardclip', 'fuzz', 'heavy', 'foldback', 'softclip']) {
    const d = DIST_FX[id];
    const lo = renderNode(d.create(48000, 1), { input, seconds: 1, params: { drive: 0, mix: 1 } });
    const hi = renderNode(d.create(48000, 1), { input, seconds: 1, params: { drive: 40, mix: 1 } });
    assert.ok(specDistance(lo.L, hi.L) > 1.5, `${d.label} : le drive ne change pas le spectre`);
  }
});
test('l’ordre des effets change le résultat (fuzz → bitcrusher ≠ bitcrusher → fuzz)', () => {
  const a = DIST_FX.fuzz.create(48000, 1), b = DEGRADE_FX.bitcrusher.create(48000, 1), a2 = DIST_FX.fuzz.create(48000, 1), b2 = DEGRADE_FX.bitcrusher.create(48000, 1);
  const pa = { drive: 24, mix: 1 }, pb = { bits: 4, mix: 1 };
  const x1 = renderNode(b, { input: renderNode(a, { input, seconds: 1, params: pa }), seconds: 1, params: pb });
  const x2 = renderNode(a2, { input: renderNode(b2, { input, seconds: 1, params: pb }), seconds: 1, params: pa });
  assert.ok(diffRms(x1.L, x2.L) > 0.02);
});
test('aucun clic quand un paramètre bouge pendant la lecture', () => {
  const d = DIST_FX.fuzz.create(48000, 1);
  const out = renderNode(d, { input, seconds: 1, paramsAt: (n, t) => n.set('drive', t < 0.5 ? 6 : 40) });
  // le plus grand saut d'un échantillon à l'autre reste borné (pas de discontinuité brutale due au saut de drive)
  let maxJump = 0; for (let i = 24000 - 200; i < 24000 + 200; i++) maxJump = Math.max(maxJump, Math.abs(out.L[i + 1] - out.L[i]));
  assert.ok(maxJump < 1.6, `saut ${maxJump}`);
});
