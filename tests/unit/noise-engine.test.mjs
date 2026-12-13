import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../../app/js/noise/engine.js';
import { peak, rms, diffRms, sine, SR } from './helpers/dsp.mjs';

const mkE = () => { const e = new Engine(SR, 7); e.addSource('white', { params: { level: -18 } }); e.addSource('industrial'); return e; };
const run = (e, sec) => e.render(sec);

test('sources → limiteur : sortie audible, bornée par le plafond, stéréo', () => {
  const e = mkE(); e.setMaster({ ceiling: -3 }); const o = run(e, 1.5);
  assert.ok(rms(o.L) > 0.01 && peak(o.L) <= 10 ** (-3 / 20) + 1e-6 && peak(o.R) <= 10 ** (-3 / 20) + 1e-6);
});
test('limiteur : master +12 dB avec 3 sources fortes — jamais au-dessus du plafond', () => {
  const e = mkE(); e.addSource('brown', { params: { level: -6 } }); e.addSource('distnoise', { params: { level: -6 } }); e.setMaster({ level: 12, ceiling: -1 }); const o = run(e, 2);
  assert.ok(peak(o.L) <= 10 ** (-1 / 20) + 1e-6 && peak(o.R) <= 10 ** (-1 / 20) + 1e-6, `${peak(o.L)}`);
  assert.equal(e.limiter.clipped, 0);
});
test('chaîne : l’ordre des modules change le résultat ; déplacer un module est effectif', () => {
  const mk = (order) => { const e = new Engine(SR, 3); e.addSource('pink'); for (const t of order) e.addFx(t); return run(e, 1.2); };
  const a = mk(['saturation', 'lowpass']), b = mk(['lowpass', 'saturation']); assert.ok(diffRms(a.L, b.L) > 1e-3);
  const e = new Engine(SR, 3); e.addSource('pink'); const x = e.addFx('saturation'); e.addFx('lowpass'); e.moveFx(x, 1); assert.deepEqual(e.chain.map((f) => f.type), ['lowpass', 'saturation']);
});
test('module désactivé = chaîne sans lui ; compare original/traité', () => {
  const mk = (on) => { const e = new Engine(SR, 3); e.addSource('pink'); e.addFx('bitcrusher', { on, params: { bits: 3 } }); return run(e, 1.2); };
  const off = mk(false), on = mk(true), ref = (() => { const e = new Engine(SR, 3); e.addSource('pink'); return run(e, 1.2); })();
  assert.ok(diffRms(off.L, ref.L) < 1e-6 && diffRms(on.L, ref.L) > 1e-3);
});
test('parallèle : la branche parallèle s’ajoute au lieu de remplacer', () => {
  const mk = (par) => { const e = new Engine(SR, 3); e.addSource('pink', { params: { level: -24 } }); e.addFx('lowpass', { params: { cutoff: 300, mix: 1 } }); e.addFx('saturation', { par, params: { drive: 30, mix: 1 } }); return run(e, 1.2); };
  assert.ok(diffRms(mk(true).L, mk(false).L) > 1e-3);
});
test('modulation : un LFO routé sur la fréquence de coupure change réellement le son', () => {
  const mk = (amt) => { const e = new Engine(SR, 3); e.addSource('white'); const f = e.addFx('lowpass', { params: { cutoff: 1200, mix: 1 } }); e.mod.addSource('m1', 'lfo', { rate: 3 }); e.mod.route('m1', f, 'cutoff', amt); return run(e, 1.5); };
  assert.ok(diffRms(mk(0.6).L, mk(0).L) > 1e-3);
});
test('macros : DIRT et GRAIN agissent sur la chaîne, et sans paramètre concerné le repli s’entend quand même', () => {
  for (const id of ['grain', 'dirt', 'chaos', 'pressure', 'decay', 'density', 'instability', 'depth']) {
    const bare = () => { const e = new Engine(SR, 3); e.addSource('pink'); e.addSource('industrial'); return e; };
    const a = bare(); const b = bare(); b.setMacro(id, 1);
    const oa = run(a, 1.5), ob = run(b, 1.5); assert.ok(diffRms(oa.L, ob.L) > 1e-3, `macro ${id} muette sur chaîne vide`);
    assert.ok(Number.isFinite(rms(ob.L)) && peak(ob.L) <= 1);
  }
  const mk = (v) => { const e = new Engine(SR, 3); e.addSource('pink'); e.addFx('hardclip', { params: { drive: 6 } }); e.setMacro('dirt', v); return run(e, 1); };
  assert.ok(diffRms(mk(0).L, mk(1).L) > 1e-3);
});
test('panic() : silence en < 30 ms, remise à zéro complète, puis resume()', () => {
  const e = mkE(); e.addFx('feedbacklab', { params: { gain: 1, excite: 1, mix: 1 } }); e.addFx('delay', { params: { feedback: 0.9 } });
  const L = new Float32Array(SR), R = new Float32Array(SR); e.process(L, R, SR);
  assert.ok(rms(L.slice(SR / 2)) > 0.01);
  e.panic(); const L2 = new Float32Array(SR / 2), R2 = new Float32Array(SR / 2); e.process(L2, R2, SR / 2);
  assert.ok(peak(L2.slice(Math.round(0.03 * SR))) === 0 && peak(R2.slice(Math.round(0.03 * SR))) === 0, 'silence après 30 ms');
  assert.ok(e.meters().panicked);
  const sum = e.chain[1].node.dl[0].buf.reduce((a, b) => a + Math.abs(b), 0); assert.equal(sum, 0, 'la chaîne a été vidée');
  e.resume(); const L3 = new Float32Array(SR), R3 = new Float32Array(SR); e.process(L3, R3, SR); assert.ok(rms(L3.slice(SR / 2)) > 0.01, 'le son revient');
});
test('protection : une valeur non finie déclenche la coupure automatique', () => {
  const e = new Engine(SR, 1); e.addSource('white'); const f = e.addFx('lowpass'); const real = e.chain[0].node.process.bind(e.chain[0].node); e.chain[0].node.process = (a, b, c, d, n) => { real(a, b, c, d, n); c[3] = NaN; };
  const L = new Float32Array(2048), R = new Float32Array(2048); e.process(L, R, 2048); assert.ok(e.meters().panicked); assert.ok(L.every(Number.isFinite));
  assert.ok(e.takeEvents().some((x) => x.type === 'runaway'));
});
test('entrée micro / fichier importé comme source', () => {
  const e = new Engine(SR, 1); const id = e.addSource('sample'); const s = sine(330, 1, SR, 0.5); e.setSample(id, s.L, s.R); const o = run(e, 1); assert.ok(rms(o.L) > 0.01);
  const e2 = new Engine(SR, 1); e2.addSource('mic', { params: { level: 0 } }); const inp = sine(440, 1, SR, 0.5); const o2 = e2.render(1, { input: inp }); assert.ok(rms(o2.L) > 0.1);
});
test('sérialisation : toJSON / fromJSON rejoue exactement le même son', () => {
  const e = mkE(); e.addFx('fuzz'); e.addFx('delay', { par: true, mix: 0.4 }); e.mod.addSource('m1', 'randmod'); e.mod.route('m1', e.chain[0].id, 'drive', 0.3); e.setMacro('dirt', 0.5);
  const j = JSON.parse(JSON.stringify(e.toJSON())); const a = run(Engine.fromJSON(j, SR), 1), b = run(Engine.fromJSON(j, SR), 1); assert.equal(diffRms(a.L, b.L), 0);
  assert.equal(Engine.fromJSON(j, SR).chain.length, 2);
});
test('interrupteur de source : rampe sans saut (pas de clic > seuil)', () => {
  const e = new Engine(SR, 2); const id = e.addSource('brown'); const L = new Float32Array(SR), R = new Float32Array(SR);
  e.process(L.subarray(0, SR / 2), R.subarray(0, SR / 2), SR / 2); e.setSource(id, { on: false }); e.process(L.subarray(SR / 2), R.subarray(SR / 2), SR / 2);
  let mx = 0; for (let i = SR / 2 - 200; i < SR / 2 + 2000; i++) mx = Math.max(mx, Math.abs(L[i + 1] - L[i])); assert.ok(mx < 0.2, `saut ${mx}`);
  assert.ok(peak(L.slice(SR / 2 + 12000)) < 1e-4, "silence après la rampe");
});

test('compare : le contournement rend le signal d’origine (sources seules), avec fondu', () => {
  const mk = (byp) => { const e = new Engine(SR, 3); e.addSource('pink'); e.addFx('bitcrusher', { params: { bits: 3 } }); e.addFx('delay'); e.setBypass(byp); return run(e, 1.2); };
  const ref = (() => { const e = new Engine(SR, 3); e.addSource('pink'); return run(e, 1.2); })();
  const b = mk(true), t = mk(false); assert.ok(diffRms(b.L.slice(SR * 0.5), ref.L.slice(SR * 0.5)) < 1e-6); assert.ok(diffRms(t.L, ref.L) > 1e-3);
});
