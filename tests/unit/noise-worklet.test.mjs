import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { bundle } from '../../scripts/build-worklet.mjs';
import { Engine } from '../../app/js/noise/engine.js';
import { FACTORY_PRESETS } from '../../app/js/noise/presets.js';
import { diffRms, rms } from './helpers/dsp.mjs';

test('le fichier worklet généré est à jour (npm run build le régénère)', () => {
  assert.equal(readFileSync(new URL('../../app/js/noise/noise-worklet.js', import.meta.url), 'utf8'), bundle());
});
test('worklet : exécuté dans un contexte isolé (sans import), il rend exactement le même son que le moteur Node', () => {
  const ports = []; let Proc = null;
  const ctx = { sampleRate: 48000, AudioWorkletProcessor: class { constructor() { this.port = { onmessage: null, postMessage: (m) => ports.push(m) }; } }, registerProcessor: (n, c) => { Proc = c; }, console };
  vm.createContext(ctx); vm.runInContext(bundle(), ctx);
  assert.ok(Proc, 'processeur enregistré');
  const state = FACTORY_PRESETS[4].build(); const p = new Proc(); p.port.onmessage({ data: { t: 'load', state } });
  const n = 128 * 200, L = new Float32Array(n), R = new Float32Array(n);
  for (let o = 0; o < n; o += 128) p.process([[]], [[L.subarray(o, o + 128), R.subarray(o, o + 128)]]);
  const ref = Engine.fromJSON(JSON.parse(JSON.stringify(state)), 48000).render(n / 48000);
  assert.ok(rms(L) > 0.01); assert.equal(diffRms(L, ref.L), 0);
  assert.ok(ports.some((m) => m.t === 'viz'), 'visualisations publiées');
  p.port.onmessage({ data: { t: 'call', method: 'panic', args: [] } }); const L2 = new Float32Array(128 * 40), R2 = new Float32Array(128 * 40);
  for (let o = 0; o < L2.length; o += 128) p.process([[]], [[L2.subarray(o, o + 128), R2.subarray(o, o + 128)]]);
  assert.equal(Math.max(...L2.slice(2000).map(Math.abs)), 0);
});
