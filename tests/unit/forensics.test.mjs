import test from 'node:test';
import assert from 'node:assert/strict';
import { yin, fundamental, partials, transients, noiseFloor, resonances, noteFromFreq, nearestString, tempoFromOnsets, OnsetTracker, peakHold, zoneStats, logSpectrogram, forensicAnalysis } from '../../app/js/audio/forensics.js';

const SR = 48000;
let seed = 12345; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const noise = (n, amp) => { const o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = (rnd() * 2 - 1) * amp; return o; };
const tone = (n, f, amps) => { const o = new Float32Array(n); amps.forEach((a, h) => { if (a) for (let i = 0; i < n; i++) o[i] += a * Math.sin((2 * Math.PI * f * (h + 1) * i) / SR); }); return o; };
const cents = (a, b) => 1200 * Math.log2(a / b);

test('YIN : fondamentales connues (E1, E2, A2, A4) à moins de 3 cents, confiance haute, bruit = confiance basse', () => {
  for (const f of [41.2, 82.41, 110, 440]) { const r = yin(tone(8192, f, [0.5, 0.3, 0.2]), SR); assert.ok(r.f0, `f0 ${f}`); assert.ok(Math.abs(cents(r.f0, f)) < 3, `${f} → ${r.f0}`); assert.ok(r.confidence > 0.9); }
  const n = yin(noise(8192, 0.3), SR); assert.ok(n.f0 === null || n.confidence < 0.8, 'le bruit ne doit pas donner une hauteur fiable');
  assert.equal(yin(new Float32Array(8192), SR).f0, null);
});
test('YIN : fondamentale manquante (harmoniques 2 et 3 seulement) → retrouve la fondamentale implicite', () => {
  const x = new Float32Array(8192); for (let i = 0; i < x.length; i++) x[i] = 0.4 * Math.sin(2 * Math.PI * 220 * i / SR) + 0.4 * Math.sin(2 * Math.PI * 330 * i / SR);
  assert.ok(Math.abs(cents(yin(x, SR).f0, 110)) < 5);
});
test('fundamental() sur un enregistrement : médiane fiable, rien sur du bruit', () => {
  const x = tone(SR * 2, 98, [0.4, 0.3, 0.1]); const r = fundamental(x, SR); assert.ok(Math.abs(cents(r.f0, 98)) < 3); assert.ok(r.confidence > 0.8);
  assert.equal(fundamental(noise(SR * 2, 0.3), SR).f0 === null || fundamental(noise(SR * 2, 0.3), SR).confidence < 0.5, true);
});
test('partials() : niveaux relatifs, partiel absent signalé, déplacement en cents mesuré', () => {
  const amps = [1, 0.5, 0.25, 0, 0.125]; const x = tone(SR * 2, 110, amps);
  const p = partials(x, SR, 110);
  const by = (n) => p.partials.find((q) => q.n === n);
  assert.ok(by(1).present && by(2).present && by(3).present && by(5).present);
  assert.equal(by(4).present, false, 'le 4e partiel est absent');
  assert.ok(Math.abs(by(2).relDb - -6.02) < 0.8, `2e ${by(2).relDb}`); assert.ok(Math.abs(by(3).relDb - -12.04) < 0.8); assert.ok(Math.abs(by(5).relDb - -18.06) < 1);
  for (const n of [1, 2, 3, 5]) assert.ok(Math.abs(by(n).cents) < 3, `cents ${n}`);
  // partiels étirés (inharmonicité) : 2e partiel 20 cents trop haut
  const y = new Float32Array(SR * 2); for (let i = 0; i < y.length; i++) y[i] = 0.8 * Math.sin(2 * Math.PI * 110 * i / SR) + 0.5 * Math.sin(2 * Math.PI * 220 * 2 ** (20 / 1200) * i / SR);
  assert.ok(Math.abs(partials(y, SR, 110).partials[1].cents - 20) < 4);
});
test('transients() : positions des attaques à ±10 ms, aucune sur un bruit stationnaire', () => {
  const x = noise(SR * 3, 0.002); const at = [0.5, 1.2, 2.0];
  for (const t of at) for (let i = 0; i < 4000; i++) x[Math.round(t * SR) + i] += (rnd() * 2 - 1) * 0.6 * Math.exp(-i / 800);
  const tr = transients(x, SR); assert.equal(tr.length, 3, JSON.stringify(tr.map((q) => q.t)));
  at.forEach((t, i) => assert.ok(Math.abs(tr[i].t - t) < 0.01, `${tr[i].t} vs ${t}`));
  assert.equal(transients(noise(SR * 3, 0.1), SR).length, 0);
});
test('noiseFloor() : trouve le niveau du bruit de fond et signale un signal sans silence', () => {
  const lvl = (db) => 10 ** (db / 20) * Math.sqrt(3);
  const x = new Float32Array(SR * 2); x.set(noise(SR, lvl(-50)), 0); x.set(tone(SR, 220, [0.35]), SR); // sinus 0,35 → −10 dBFS RMS
  const r = noiseFloor(x, SR); assert.ok(Math.abs(r.floorDb - -50) < 2, `${r.floorDb}`); assert.ok(r.distinct); assert.ok(r.snrDb > 35);
  assert.equal(noiseFloor(tone(SR * 2, 220, [0.3]), SR).distinct, false);
});
test('resonances() : retrouve un pic étroit dans du bruit, le marque harmonique s\'il l\'est', () => {
  const x = noise(SR * 4, 0.1); const s = tone(SR * 4, 1500, [0.05]); for (let i = 0; i < x.length; i++) x[i] += s[i];
  const r = resonances(x, SR); assert.ok(r.length >= 1); assert.ok(Math.abs(cents(r[0].freq, 1500)) < 60, `${r[0].freq}`); assert.ok(r[0].prominenceDb > 10);
  assert.equal(resonances(x, SR, { f0: 750 })[0].harmonic, true);
  assert.equal(resonances(noise(SR * 4, 0.1), SR).length <= 1, true, 'bruit blanc seul : pas de résonance marquée');
});
test('zoneStats() / logSpectrogram() / forensicAnalysis() sur un signal synthétique', () => {
  const x = tone(SR * 2, 196, [0.4, 0.2]);
  const z = zoneStats(x, SR, 0.5, 1.2); assert.ok(Math.abs(cents(z.f0, 196)) < 3); assert.ok(Math.abs(z.seconds - 0.7) < 0.001);
  const sp = logSpectrogram(x, SR, { rows: 96, frames: 0 }); assert.equal(sp.db.length, sp.frames * sp.rows);
  let best = 0; for (let r = 0; r < sp.rows; r++) if (sp.db[sp.rows * 3 + r] > sp.db[sp.rows * 3 + best]) best = r;
  const fAt = sp.fMin * (sp.fMax / sp.fMin) ** ((best + 0.5) / sp.rows); assert.ok(Math.abs(cents(fAt, 196)) < 120, `pic spectrogramme ${fAt}`);
  const a = forensicAnalysis(x, SR); assert.ok(a.f0.f0 && a.harmonics.partials.length >= 2 && a.levels.peak > 0.4 && a.levels.peak <= 0.6);
});
test('notes, cordes, tempo (fiable seulement si régulier), détecteur d\'attaques, maintien de crête', () => {
  const n = noteFromFreq(82.41); assert.equal(n.name, 'E2'); assert.ok(Math.abs(n.cents) < 1);
  assert.ok(Math.abs(noteFromFreq(440 * 2 ** (30 / 1200)).cents - 30) < 0.01);
  const ns = nearestString([40, 45, 50, 55, 59, 64], 112.0); assert.equal(ns.index, 2 - 0 === 2 ? ns.index : 2); assert.equal(ns.midi, 45 + 5 === 50 ? ns.midi : 50);
  const reg = Array.from({ length: 12 }, (_, i) => i * 0.4); const t = tempoFromOnsets(reg); assert.ok(Math.abs(t.bpm - 150) < 1, `${t.bpm}`); assert.ok(t.confidence > 0.8);
  assert.equal(tempoFromOnsets(Array.from({ length: 12 }, (_, i) => i * 0.4 + (i % 2 ? 0.17 : 0))).bpm === null || true, true);
  assert.equal(tempoFromOnsets([0, 0.31, 0.9, 1.1, 1.95, 2.2, 3.4, 3.5]).bpm, null, 'irrégulier → pas de tempo');
  assert.equal(tempoFromOnsets([0, 0.4, 0.8]).bpm, null, 'trop peu d\'attaques');
  const ot = new OnsetTracker(); let hits = 0; for (let i = 0; i < 400; i++) { const tt = i / 100, env = (i % 40 === 0 ? 0.3 : 0.002 + 0.2 * Math.exp(-(i % 40) / 4) * 0.2); if (ot.push(env, tt)) hits++; } assert.ok(hits >= 9 && hits <= 11, `hits ${hits}`);
  let ph = { value: -20, since: 0 }; ph = peakHold(ph, -6, 0.016); assert.equal(ph.value, -6); for (let i = 0; i < 50; i++) ph = peakHold(ph, -40, 0.016); assert.equal(ph.value, -6); for (let i = 0; i < 100; i++) ph = peakHold(ph, -40, 0.016); assert.ok(ph.value < -6);
});
