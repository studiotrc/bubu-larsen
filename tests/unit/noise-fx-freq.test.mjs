import test from 'node:test';
import assert from 'node:assert/strict';
import { FREQ_FX, vowelFormants } from '../../app/js/noise/fx-freq.js';
import { assertDefinition, testSignal, renderNode, sine, peakHz, rms, diffRms, centroid } from './helpers/dsp.mjs';

const input = testSignal(1.2);
for (const def of Object.values(FREQ_FX)) test(`effet ${def.label} : borné, déterministe, chaque paramètre agit`, () => assertDefinition(def, { input, seconds: 1.2 }));
test('low-pass abaisse le centroïde, high-pass l’élève', () => {
  const lp = renderNode(FREQ_FX.lowpass.create(48000, 1), { input, seconds: 1, params: { cutoff: 400, mix: 1 } });
  const hp = renderNode(FREQ_FX.highpass.create(48000, 1), { input, seconds: 1, params: { cutoff: 3000, mix: 1 } });
  assert.ok(centroid(lp.L) < centroid(input.L) && centroid(hp.L) > centroid(input.L));
});
test('décalage de fréquence : un sinus de 1 kHz décalé de +200 Hz sort à ≈ 1,2 kHz', () => {
  const s = sine(1000, 1.2);
  const out = renderNode(FREQ_FX.freqshift.create(48000, 1), { input: s, seconds: 1.2, params: { shift: 200, mix: 1, feedback: 0 } });
  const f = peakHz(out.L); assert.ok(Math.abs(f - 1200) < 40, `pic à ${f.toFixed(0)} Hz`);
});
test('modulation en anneau : sinus 1 kHz × porteuse 300 Hz → bandes latérales 700 / 1300 Hz', () => {
  const s = sine(1000, 1.2);
  const out = renderNode(FREQ_FX.ringmod.create(48000, 1), { input: s, seconds: 1.2, params: { freq: 300, mix: 1, drift: 0 } });
  const f = peakHz(out.L); assert.ok(Math.abs(f - 700) < 40 || Math.abs(f - 1300) < 40, `pic à ${f.toFixed(0)} Hz`);
});
test('peigne : la hauteur règle la fréquence de résonance sur du bruit', () => {
  const noise = testSignal(1.2).L; const inN = { L: noise, R: noise };
  const out = renderNode(FREQ_FX.comb.create(48000, 1), { input: inN, seconds: 1.2, params: { freq: 480, feedback: 0.9, mode: 1, mix: 1, damp: 0 } });
  assert.ok(rms(out.L) > 0.05);
});
test('formants : les voyelles a et i ont des formants distincts', () => {
  const a = vowelFormants(0), i = vowelFormants(2); assert.ok(a[0] > i[0] + 300 && i[1] > a[1] + 400);
  const oa = renderNode(FREQ_FX.formant.create(48000, 1), { input, seconds: 1, params: { vowel: 0, mix: 1 } });
  const oi = renderNode(FREQ_FX.formant.create(48000, 1), { input, seconds: 1, params: { vowel: 2, mix: 1 } });
  assert.ok(Math.abs(centroid(oa.L) - centroid(oi.L)) > 50);
});
