import test from 'node:test';
import assert from 'node:assert/strict';
import { FEEDBACK_FX } from '../../app/js/noise/feedback.js';
import { Limiter } from '../../app/js/noise/limiter.js';
import { assertDefinition, testSignal, renderNode, rms, peak, sine, peakHz, SR } from './helpers/dsp.mjs';

const def = FEEDBACK_FX.feedbacklab;
test('Feedback Lab : borné, déterministe, chaque paramètre agit', () => assertDefinition(def, { input: testSignal(1.5), seconds: 1.5 }));

test('chaque mode : excitation seule → son, sous le plafond, aux gains extrêmes', () => {
  for (let mode = 0; mode < 4; mode++) for (const gain of [0.3, 1]) for (const instab of [0, 1]) {
    const node = def.create(SR, 4);
    const out = renderNode(node, { seconds: 4, params: { mode, gain, instab, excite: 1, mix: 1, ceiling: -9 }, setup: (n) => n.trigger(1) });
    const c = 10 ** (-9 / 20) * 1.4 * 1.01;
    assert.ok(peak(out.L) <= c && peak(out.R) <= c, `mode ${mode} gain ${gain} instab ${instab} : crête ${peak(out.L)}`);
    assert.ok(rms(out.L.slice(SR * 2)) > 1e-4, `mode ${mode} gain ${gain} : silencieux`);
  }
});

test('gain maximal sur 20 s avec un signal fort : jamais d’emballement ni de NaN', () => {
  for (let mode = 0; mode < 4; mode++) {
    const node = def.create(SR, 9); const inp = sine(220, 20, SR, 0.9);
    const out = renderNode(node, { seconds: 20, input: inp, params: { mode, gain: 1, instab: 1, excite: 1, mix: 1, ceiling: 0 } });
    assert.ok(Number.isFinite(rms(out.L)) && peak(out.L) < 1.5, `mode ${mode} crête ${peak(out.L)}`);
  }
});

test('stop() : silence complet en moins de 100 ms, puis resume', () => {
  const node = def.create(SR, 2);
  const out = renderNode(node, { seconds: 2, params: { mode: 1, gain: 1, excite: 1, mix: 1 }, setup: (n) => n.trigger(1), paramsAt: (n, t) => { if (t > 1 && !n.stopped) n.stop(); } });
  assert.ok(rms(out.L.slice(SR * 0.9, SR * 1.0)) > 1e-3, 'son avant stop');
  assert.ok(peak(out.L.slice(Math.round(SR * 1.1))) < 1e-3, 'silence après stop');
});

test('freeze : la boucle se maintient après la coupure de l’excitation', () => {
  const node = def.create(SR, 3); const a = sine(220, 3, SR, 0.4);
  for (let i = SR; i < a.L.length; i++) a.L[i] = a.R[i] = 0;
  const out = renderNode(node, { seconds: 3, input: a, params: { mode: 0, gain: 0.8, excite: 0, instab: 0, mix: 1 }, paramsAt: (n, t) => { if (t > 0.9) n.set('freeze', 1); } });
  const r1 = rms(out.L.slice(SR * 1.2, SR * 1.5)), r2 = rms(out.L.slice(SR * 2.5, SR * 3));
  assert.ok(r1 > 1e-3 && r2 > r1 * 0.2, `${r1} → ${r2}`);
});

test('snapshot / restore : réglages et état de boucle rappelés à l’identique', () => {
  const a = def.create(SR, 5); renderNode(a, { seconds: 1, params: { mode: 2, gain: 0.9, excite: 1, mix: 1 }, setup: (n) => n.trigger(1) });
  const snap = a.snapshot(); const b = def.create(SR, 5); b.restore(snap);
  assert.equal(b.p.mode, 2); assert.ok(Math.abs(b.p.gain - 0.9) < 1e-6);
  assert.deepEqual(Array.from(b.ch[0].dl.buf.slice(0, 64)), Array.from(a.ch[0].dl.buf.slice(0, 64)));
});

test('Limiteur : la sortie ne dépasse jamais le plafond, même sur un signal à +20 dB', () => {
  const lim = new Limiter(SR, -3); const n = SR * 2, L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) { L[i] = 10 * Math.sin(i * 0.05) * (i > SR ? 1 : 0.1); R[i] = (i % 997 === 0 ? 30 : 0.2); }
  for (let o = 0; o < n; o += 128) lim.process(L.subarray(o, o + 128), R.subarray(o, o + 128), Math.min(128, n - o));
  const c = 10 ** (-3 / 20); assert.ok(peak(L) <= c + 1e-6 && peak(R) <= c + 1e-6, `${peak(L)}`);
  assert.equal(lim.clipped, 0, 'l’écrêtage de sécurité n’a pas dû servir');
});
test('Limiteur : transparent sous le plafond', () => {
  const lim = new Limiter(SR, -1); const s = sine(440, 1, SR, 0.3); const ref = Float32Array.from(s.L); const R = Float32Array.from(s.R);
  lim.process(s.L, R, s.L.length); const D = lim.latency; let d = 0; for (let i = D + 10; i < ref.length; i++) d = Math.max(d, Math.abs(s.L[i] - ref[i - D]));
  assert.ok(d < 1e-6, `écart ${d}`);
});
