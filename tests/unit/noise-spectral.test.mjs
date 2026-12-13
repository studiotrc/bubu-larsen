import test from 'node:test';
import assert from 'node:assert/strict';
import { FFT, STFT } from '../../app/js/noise/stft.js';
import { SPECTRAL_FX, BANDS, bandOfHz, hzOfBand } from '../../app/js/noise/spectral.js';
import { assertDefinition, testSignal, renderNode, rms, sine, bands, peakHz, SR } from './helpers/dsp.mjs';

test('FFT : aller-retour sans perte et pic à la bonne fréquence', () => {
  const f = new FFT(1024), re = new Float64Array(1024), im = new Float64Array(1024), ref = new Float64Array(1024);
  for (let i = 0; i < 1024; i++) ref[i] = re[i] = Math.sin(2 * Math.PI * 64 * i / 1024) + 0.3 * Math.sin(2 * Math.PI * 200 * i / 1024);
  f.transform(re, im); let kmax = 0, m = 0; for (let k = 0; k < 512; k++) { const a = Math.hypot(re[k], im[k]); if (a > m) { m = a; kmax = k; } } assert.equal(kmax, 64);
  f.transform(re, im, true); for (let i = 0; i < 1024; i++) assert.ok(Math.abs(re[i] - ref[i]) < 1e-9);
});
test('STFT : reconstruction transparente avec latence = N', () => {
  const s = new STFT(1024, 256); const x = testSignal(1).L, y = new Float32Array(x.length); for (let i = 0; i < x.length; i++) y[i] = s.process(x[i]);
  let d = 0; for (let i = 4000; i < x.length - 1100; i++) d = Math.max(d, Math.abs(y[i + 1024] - x[i])); assert.ok(d < 1e-3, `écart ${d}`);
});
test('Spectral Manipulator : borné, déterministe, chaque paramètre agit', () => assertDefinition(SPECTRAL_FX.spectral, { input: testSignal(1.5), seconds: 1.5 }));
test('masque dessiné : une zone effacée supprime réellement l’énergie de cette zone, le reste est intact', () => {
  const noise = testSignal(2).L; const inp = { L: noise, R: noise };
  const lo = bandOfHz(900), hi = bandOfHz(2200);
  const mk = (mask) => renderNode(SPECTRAL_FX.spectral.create(SR, 1), { input: inp, seconds: 2, setup: (n) => { if (mask) n.setMask(mask); } });
  const flat = mk(null);
  const mask = new Float32Array(BANDS).fill(1); for (let b = 0; b < BANDS; b++) if (b >= lo && b <= hi) mask[b] = 0;
  const cut = mk(mask);
  const e = (a, f1, f2) => { const B = bands(a.slice(SR * 0.5), SR); return B; };
  const rng_ = (buf, f1, f2) => { // énergie dans [f1, f2] par DFT grossière via Goertzel
    let acc = 0; const seg = buf.slice(SR * 0.5, SR * 0.5 + 16384); for (let f = f1; f < f2; f += 50) { let re = 0, im = 0; for (let i = 0; i < seg.length; i++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / seg.length); re += seg[i] * w * Math.cos(2 * Math.PI * f * i / SR); im += seg[i] * w * Math.sin(2 * Math.PI * f * i / SR); } acc += re * re + im * im; } return acc; };
  const inBand = rng_(cut.L, 1000, 2000) / rng_(flat.L, 1000, 2000), outBand = rng_(cut.L, 4000, 6000) / rng_(flat.L, 4000, 6000);
  assert.ok(inBand < 0.01, `zone effacée : ${inBand}`); assert.ok(outBand > 0.8 && outBand < 1.2, `hors zone : ${outBand}`);
});
test('masque : un renforcement (gain 2) augmente l’énergie de la zone', () => {
  const noise = testSignal(2).L; const inp = { L: noise, R: noise };
  const mask = new Float32Array(BANDS).fill(1); for (let b = 0; b < BANDS; b++) mask[b] = 2;
  const a = renderNode(SPECTRAL_FX.spectral.create(SR, 1), { input: inp, seconds: 2 }), b = renderNode(SPECTRAL_FX.spectral.create(SR, 1), { input: inp, seconds: 2, setup: (n) => n.setMask(mask) });
  assert.ok(rms(b.L.slice(SR)) > rms(a.L.slice(SR)) * 1.7);
});
test('décalage de bins : un sinus de 1 kHz monte d’environ 20 bins (≈ 940 Hz)', () => {
  const o = renderNode(SPECTRAL_FX.spectral.create(SR, 1), { input: sine(1000, 1.5), seconds: 1.5, params: { shift: 20 } });
  const f = peakHz(o.L.slice(SR * 0.5)); assert.ok(Math.abs(f - (1000 + 20 * SR / 1024)) < 60, `${f}`);
});
test('gel du spectre : le son persiste après la fin de l’entrée', () => {
  const a = sine(500, 3, SR, 0.5); for (let i = SR; i < a.L.length; i++) a.L[i] = a.R[i] = 0;
  const o = renderNode(SPECTRAL_FX.spectral.create(SR, 1), { input: a, seconds: 3, paramsAt: (n, t) => { if (t > 0.7) n.set('freeze', 1); } });
  assert.ok(rms(o.L.slice(SR * 2, SR * 2.5)) > 0.05);
});
