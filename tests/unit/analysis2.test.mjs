// Analyse approfondie : tests sur des riffs SYNTHÉTISÉS par le moteur de TAB (vérité terrain connue : Am – F – C – G en power chords, 120 BPM).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../../app/js/tab/model.js';
import { noteEvents, renderEvents } from '../../app/js/tab/events.js';
import { analyze } from '../../app/js/audio/analysis.js';
import { deepAnalyze, dominantNotes, keyConfidence, matchChord, tempoVariation, tuningOffset, confidenceLabel, PC_NAMES } from '../../app/js/audio/analysis2.js';

const SR = 44100;
const PROG = [[[1, 0], [2, 2]], [[0, 1], [1, 3]], [[1, 3], [2, 5]], [[0, 3], [1, 5]]]; // A5 F5 C5 G5 (cordes graves)
function riff(bpm = 120, measures = 8, perBeat = 2) {
  const t = T.createTab({ title: 'x', tuning: [...T.STANDARD[6]], tempo: bpm, measures });
  for (let m = 0; m < measures; m++) { const ch = PROG[Math.floor(m / (measures / 4)) % 4]; for (let b = 0; b < 4 * perBeat; b++) for (const [s, f] of ch) T.setNote(t, m, b, s, f, {}); }
  return t;
}
const render = (t, instrument) => renderEvents(noteEvents(t, { speed: 1 }).events, SR, { instrument });
const roots = (chords) => { const out = []; for (const c of chords) { if (!c.name) continue; const r = c.name.match(/^[A-G]#?/)[0]; if (out[out.length - 1] !== r) out.push(r); } return out; };

test('analyse approfondie sur un riff saturé : tempo, tonalité, notes dominantes, suite d’accords', () => {
  const pcm = render(riff(), 'drive');
  const base = analyze(pcm, SR);
  const d = deepAnalyze(pcm, SR, base);
  assert.ok(base.tempo.candidates.some((b) => Math.abs(b - 120) < 2), `tempo ${base.tempo.candidates}`);
  assert.equal(base.key.key.name, 'A mineur');
  assert.ok(d.keyConfidence > 0.5, 'confiance de tonalité élevée sur un signal net');
  assert.ok(d.dominant.slice(0, 3).some((n) => n.name === 'A'));
  assert.ok(d.dominant.every((n) => n.share > 0 && n.share <= 1));
  const r = roots(d.chords.chords);
  assert.deepEqual(r.filter((x) => ['A', 'F', 'C', 'G'].includes(x)), ['A', 'F', 'C', 'G'], `racines détectées : ${r}`);
  assert.ok(d.chords.chords.find((c) => c.name === 'A5'), 'power chord La5 reconnu comme tel (pas A7 ni Esus4)');
  assert.ok(d.chords.confidence > 0.5);
});

test('le chiffrage reste indéterminé sans accents réels ; la variation de tempo d’un tempo fixe est nulle', () => {
  const pcm = render(riff(), 'drive');
  const d = deepAnalyze(pcm, SR, analyze(pcm, SR));
  assert.ok(d.timeSig.guess === null || d.timeSig.confidence >= 0.2, 'jamais de chiffrage affirmé avec une confiance faible');
  assert.ok(d.tempoVariation.windows.length >= 2);
  assert.ok(d.tempoVariation.spread < 3, `écart de tempo ${d.tempoVariation.spread} %`);
  const short = tempoVariation(pcm.subarray(0, SR * 5), SR, 120);
  assert.equal(short.spread, null); assert.match(short.note, /trop courte/);
});

test('écart d’accordage : un signal ralenti de 30 cents est mesuré à ±5 cents près', () => {
  const pcm = render(riff(), 'clean');
  const ref = tuningOffset(pcm, SR);
  const ratio = 2 ** (30 / 1200);
  const out = new Float32Array(Math.floor(pcm.length / ratio));
  for (let i = 0; i < out.length; i++) { const x = i * ratio, i0 = Math.floor(x), f = x - i0; out[i] = pcm[i0] * (1 - f) + (pcm[i0 + 1] || 0) * f; }
  const sharp = tuningOffset(out, SR);
  assert.ok(ref.cents != null && sharp.cents != null);
  assert.ok(Math.abs(sharp.cents - ref.cents - 30) < 5, `${ref.cents} → ${sharp.cents}`);
  assert.equal(tuningOffset(new Float32Array(1000), SR).cents, null, 'trop court : aucune valeur inventée');
  assert.equal(tuningOffset(new Float32Array(SR * 3), SR).reliable, false, 'silence : jamais « fiable »');
});

test('utilitaires : parts des notes, confiance, modèles d’accords, libellés', () => {
  const ch = new Float64Array(12); ch[9] = 6; ch[4] = 3; ch[2] = 1;
  const dom = dominantNotes(ch, 2);
  assert.deepEqual(dom.map((x) => x.name), ['A', 'E']); assert.ok(Math.abs(dom[0].share - 0.6) < 1e-9);
  assert.deepEqual(dominantNotes(new Float64Array(12)), []);
  assert.equal(keyConfidence([]), 0);
  assert.ok(keyConfidence([{ score: 0.9 }, { score: 0.5 }]) > keyConfidence([{ score: 0.5 }, { score: 0.49 }]));
  const maj = new Float64Array(12); [0, 4, 7].forEach((i) => { maj[i] = 1; });
  assert.equal(matchChord(maj)[0].name, 'C');
  const min = new Float64Array(12); [9, 0, 4].forEach((i) => { min[i] = 1; });
  assert.equal(matchChord(min)[0].name, 'Am');
  assert.deepEqual(matchChord(new Float64Array(12)), []);
  assert.equal(PC_NAMES.length, 12);
  assert.deepEqual([0.9, 0.5, 0.1, 0].map(confidenceLabel), ['ÉLEVÉE', 'MOYENNE', 'FAIBLE', 'AUCUNE']);
});
