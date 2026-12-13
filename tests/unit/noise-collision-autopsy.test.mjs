import test from 'node:test';
import assert from 'node:assert/strict';
import { collide, COLLISION_MODES } from '../../app/js/noise/collision.js';
import { autopsyPlan, applyPlan, resonanceMask } from '../../app/js/noise/autopsy.js';
import { Engine } from '../../app/js/noise/engine.js';
import { forensicAnalysis } from '../../app/js/audio/forensics.js';

const SR = 48000;
const sine = (f, s, a = 0.4) => { const x = new Float32Array(Math.round(SR * s)); for (let i = 0; i < x.length; i++) x[i] = a * Math.sin(2 * Math.PI * f * i / SR); return x; };
const mono = (x) => ({ L: x, R: x, sr: SR });
const rms = (x) => { let s = 0; for (const v of x) s += v * v; return Math.sqrt(s / x.length); };
const peak = (x) => { let p = 0; for (const v of x) p = Math.max(p, Math.abs(v)); return p; };

test('collision : chaque mode produit un signal fini, non nul et borné', () => {
  const A = mono(sine(220, 1)), B = mono(sine(317, 1));
  for (const mode of Object.keys(COLLISION_MODES)) {
    const o = collide(A, B, { mode, amount: 0.8, mix: 1 });
    assert.equal(o.L.length, SR); assert.ok(rms(o.L) > 0.01, mode + ' silencieux'); assert.ok(peak(o.L) <= 0.951 && peak(o.R) <= 0.951, mode + ' dépasse');
    for (const v of o.L) assert.ok(Number.isFinite(v));
  }
});
test('collision RING : A×B crée la somme et la différence des fréquences', () => {
  const o = collide(mono(sine(1000, 1)), mono(sine(300, 1)), { mode: 'ring', amount: 1, mix: 1 });
  const goertzel = (x, f) => { let re = 0, im = 0; for (let i = 0; i < x.length; i++) { re += x[i] * Math.cos(2 * Math.PI * f * i / SR); im -= x[i] * Math.sin(2 * Math.PI * f * i / SR); } return Math.hypot(re, im) / x.length; };
  assert.ok(goertzel(o.L, 700) > 8 * goertzel(o.L, 1000) && goertzel(o.L, 1300) > 8 * goertzel(o.L, 1000));
});
test('collision INTERFÉRENCE : deux sources identiques en opposition s\'annulent à mix 1', () => {
  const x = sine(500, 1), o = collide(mono(x), mono(x), { mode: 'interference', amount: 1, mix: 1, offsetMs: 0.0001 });
  assert.ok(rms(o.L.subarray(2000)) < 0.05 * rms(x) + 0.02);
});
test('collision : durées inégales → durée du plus long ; mode inconnu → erreur', () => {
  assert.equal(collide(mono(sine(100, 0.5)), mono(sine(130, 1)), { mode: 'envelope' }).L.length, SR);
  assert.throws(() => collide(mono(sine(1, 0.1)), mono(sine(1, 0.1)), { mode: 'x' }));
});
test('autopsie : plan basé sur les mesures, chaîne rendable et non silencieuse', () => {
  const x = new Float32Array(SR * 2); for (let i = 0; i < x.length; i++) x[i] = 0.3 * Math.sin(2 * Math.PI * 110 * i / SR) + 0.2 * Math.sin(2 * Math.PI * 1760 * i / SR);
  const a = forensicAnalysis(x, SR), plan = autopsyPlan(a, { intensity: 0.6 });
  assert.ok(plan.chain.length >= 1 && plan.notes.length >= 1 && plan.chain.every((s) => s.note));
  const e = new Engine(SR, 3); const { fxIds } = applyPlan(e, plan, mono(x)); assert.equal(fxIds.length, plan.chain.length);
  const o = e.render(1, { tail: 0.2 }); assert.ok(rms(o.L) > 0.001); for (const v of o.L) assert.ok(Number.isFinite(v));
});
test('autopsie : masque de résonances (64 bandes) et plan par défaut sans mesure saillante', () => {
  const m = resonanceMask([{ freq: 500 }], { mode: 'isolate' }); assert.equal(m.length, 64); assert.ok(Math.max(...m) > 1 && Math.min(...m) < 0.2);
  const plan = autopsyPlan({ resonances: [], levels: { crestDb: 6 }, noise: {}, noisiness: {}, f0: {} }); assert.equal(plan.chain.length, 1);
});

import { resample } from '../../app/js/noise/resample.js';
test('rééchantillonnage : la fréquence est conservée (44,1 k → 48 k)', () => {
  const x = new Float32Array(44100); for (let i = 0; i < x.length; i++) x[i] = Math.sin(2 * Math.PI * 440 * i / 44100);
  const y = resample(x, 44100, 48000); assert.equal(y.length, 48000);
  let z = 0; for (let i = 1; i < y.length; i++) if (y[i - 1] < 0 && y[i] >= 0) z++;
  assert.ok(Math.abs(z - 440) <= 2, 'passages par zéro : ' + z);
});
