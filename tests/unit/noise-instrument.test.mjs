import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../../app/js/noise/engine.js';
import { scaleNotes, ensureInstrument, playNote, stopNote, killNote, midiHz, midiName, INSTRUMENT_DEFAULTS } from '../../app/js/noise/instrument.js';
import { fundamental } from '../../app/js/audio/forensics.js';
const SR = 48000;
const mk = () => { const e = new Engine(SR, 5); const api = { state: () => e.toJSON(), call: (m, ...a) => e[m](...a), nodeCall: (id, m, ...a) => e.slot(id).node[m](...a) }; return { e, api }; };
const run = (e, s) => { const n = Math.round(SR * s), L = new Float32Array(n), R = new Float32Array(n); for (let o = 0; o < n; o += 512) e.process(L.subarray(o, o + 512), R.subarray(o, o + 512), Math.min(512, n - o)); return L; };
const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);

test('gammes : notes dans la plage du Feedback Lab, noms corrects', () => {
  const n = scaleNotes(40, 'minor', 12); assert.equal(n.length, 12); assert.equal(n[0].name, 'E2'); assert.ok(n.every((x) => x.hz >= 40 && x.hz <= 2000));
  assert.ok(Math.abs(midiHz(69) - 440) < 1e-9); assert.equal(midiName(69), 'A4');
  assert.ok(scaleNotes(100, 'chromatic', 40).every((x) => x.hz <= 2000));
});
test('instrument : ensureInstrument crée un seul Feedback Lab réutilisé', () => {
  const { api, e } = mk(); const a = ensureInstrument(api), b = ensureInstrument(api); assert.equal(a, b); assert.equal(e.chain.filter((f) => f.type === 'feedbacklab').length, 1);
});
test('instrument : une note sonne à la bonne hauteur, reste bornée, puis STOP la fait chuter', () => {
  const { e, api } = mk(); const id = ensureInstrument(api); const hz = playNote(api, id, 220, 1); assert.equal(hz, 220);
  const x = run(e, 1.2); assert.ok(rms(x.subarray(SR * 0.3)) > 0.002, 'silencieux');
  assert.ok(Math.max(...x.map(Math.abs)) < 2, 'dépasse'); const f = fundamental(x.subarray(Math.round(SR * 0.3)), SR, { win: 8192, windows: 4, fMin: 60, fMax: 800 });
  assert.ok(f.f0 && Math.abs(1200 * Math.log2(f.f0 / 220)) < 80, 'hauteur ' + f.f0);
  stopNote(api, id); run(e, 0.3); const tail = run(e, 0.3); assert.ok(rms(tail) < 0.002, 'ne chute pas : ' + rms(tail));
});
test('instrument : gain maximal et notes enchaînées ne s\'emballent jamais ; KILL vide la boucle', () => {
  const { e, api } = mk(); const id = ensureInstrument(api); e.setParam(id, 'gain', 1); e.setParam(id, 'instab', 1);
  let peak = 0; for (const hz of [55, 82, 110, 165, 1500, 40, 2000]) { playNote(api, id, hz, 1); const x = run(e, 0.4); for (const v of x) { assert.ok(Number.isFinite(v)); peak = Math.max(peak, Math.abs(v)); } }
  assert.ok(peak < 4, 'crête ' + peak); killNote(api, id); run(e, 0.15); assert.ok(rms(run(e, 0.2)) < 0.01);
  assert.ok(INSTRUMENT_DEFAULTS.ceiling <= -3);
});
