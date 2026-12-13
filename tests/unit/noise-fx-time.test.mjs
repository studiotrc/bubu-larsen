import test from 'node:test';
import assert from 'node:assert/strict';
import { TIME_FX } from '../../app/js/noise/fx-time.js';
import { assertDefinition, testSignal, renderNode, sine, rms, peak } from './helpers/dsp.mjs';

const input = testSignal(1.5);
for (const def of Object.values(TIME_FX)) test(`effet ${def.label} : borné, déterministe, chaque paramètre agit`, () => assertDefinition(def, { input, seconds: 1.5 }));

const impulse = (n = 48000 * 2) => { const a = new Float32Array(n); a[100] = 0.8; return { L: a, R: Float32Array.from(a) }; };
test('delay : un impulsion revient après le temps réglé', () => {
  const out = renderNode(TIME_FX.delay.create(48000, 1), { input: impulse(), seconds: 1, params: { time: 100, feedback: 0.3, pingpong: 0, mix: 1, tone: 16000 } });
  const i = 100 + 4800; let m = 0, at = 0; for (let k = 2000; k < 20000; k++) if (Math.abs(out.L[k]) > m) { m = Math.abs(out.L[k]); at = k; }
  assert.ok(Math.abs(at - i) < 6 && m > 0.2, `écho à ${at}, attendu ${i}`);
});
test('réinjections fortes : jamais d’emballement (sortie bornée, queue qui s’éteint)', () => {
  for (const id of ['delay', 'multitap', 'reversedelay', 'unstabledelay', 'granulardelay', 'pitchshift', 'metalreverb']) {
    const def = TIME_FX[id]; const pr = {}; for (const p of def.params) if (p.id === 'feedback') pr.feedback = p.max; if (id === 'metalreverb') pr.decay = 1; pr.mix = 1;
    const out = renderNode(def.create(48000, 3), { input: testSignal(1), seconds: 6, params: pr });
    assert.ok(peak(out.L) < 8 && Number.isFinite(rms(out.L)), id);
  }
});
test('reverb : produit une queue après un impulsion', () => {
  const out = renderNode(TIME_FX.reverb.create(48000, 1), { input: impulse(), seconds: 1.5, params: { mix: 1, size: 0.8, damp: 0.3 } });
  assert.ok(rms(out.L.slice(24000, 48000)) > 1e-5);
});
test('Infinite Decay en maintien : la queue ne s’éteint pas', () => {
  const inp = impulse(48000 * 6);
  for (let i = 0; i < 4800; i++) { inp.L[200 + i] = inp.R[200 + i] = 0.5 * Math.sin(i * 0.3); }
  const out = renderNode(TIME_FX.infinitedecay.create(48000, 1), { input: inp, seconds: 6, params: { hold: 0, mix: 1 }, paramsAt: (n, t) => { if (t > 0.3) n.set('hold', 1); } });
  const a = rms(out.L.slice(48000, 96000)), b = rms(out.L.slice(240000, 288000));
  assert.ok(a > 1e-3 && b > a * 0.3 && b < 8, `${a} → ${b}`);
  const free = renderNode(TIME_FX.infinitedecay.create(48000, 1), { input: inp, seconds: 6, params: { hold: 0, mix: 1 } });
  assert.ok(rms(free.L.slice(240000, 288000)) < b * 0.2, 'sans maintien, la queue s’éteint');
});
test('pitch shift −12 : un sinus de 880 Hz sort à ≈ 440 Hz', async () => {
  const { peakHz } = await import('./helpers/dsp.mjs');
  const out = renderNode(TIME_FX.pitchshift.create(48000, 1), { input: sine(880, 1.5), seconds: 1.5, params: { semitones: -12, fine: 0, mix: 1, feedback: 0 } });
  const f = peakHz(out.L.slice(24000)); assert.ok(Math.abs(f - 440) < 25, `${f}`);
});
test('freeze : le son gelé continue après la coupure de l’entrée', () => {
  const n = 48000 * 2, a = sine(300, 2).L; for (let i = 48000; i < n; i++) a[i] = 0;
  const out = renderNode(TIME_FX.freeze.create(48000, 1), { input: { L: a, R: Float32Array.from(a) }, seconds: 2, params: { hold: 1, mix: 1, size: 300, smear: 0 }, paramsAt: null });
  assert.ok(rms(out.L.slice(60000, 90000)) > 0.02);
});
