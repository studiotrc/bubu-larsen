import test from 'node:test';
import assert from 'node:assert/strict';
import { fft, levels, peaksOf, spectrum, estimateTempo, estimateKey, detectPitch } from '../../app/js/audio/analysis.js';
import { karplusStrong, renderChord, renderProgression } from '../../app/js/audio/synth.js';
import { midiToFreq, noteToMidi, parseChord, tuningMidis } from '../../app/js/audio/theory.js';

const SR = 44100;
const sine = (f, sec, amp = 0.5) => Float32Array.from({ length: Math.floor(SR * sec) }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / SR));
const cents = (a, b) => 1200 * Math.log2(a / b);

test('FFT : un sinus tombe dans le bon bin', () => {
  const n = 1024;
  const re = Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * 64 * i) / n));
  const im = new Float32Array(n);
  fft(re, im);
  let best = 0;
  for (let k = 1; k < n / 2; k++) if (Math.hypot(re[k], im[k]) > Math.hypot(re[best], im[best])) best = k;
  assert.equal(best, 64);
});

test('niveaux : pic, RMS, écrêtage', () => {
  const l = levels(sine(440, 1, 0.5));
  assert.ok(Math.abs(l.peak - 0.5) < 1e-3);
  assert.ok(Math.abs(l.rmsDb - -9.03) < 0.1); // 0.5/√2 → −9,03 dBFS
  assert.ok(Math.abs(l.crestDb - 3.01) < 0.1);
  assert.equal(l.clips, 0);
  const clipped = levels(Float32Array.from([1, 1, 0.2, -1, 0]));
  assert.equal(clipped.clips, 3);
});

test('enveloppe d’affichage : longueur et plage', () => {
  const p = peaksOf(sine(100, 2, 1), 300);
  assert.equal(p.length, 300);
  assert.ok(p.every((v) => v >= 0 && v <= 255));
  assert.ok(Math.max(...p) >= 250);
});

test('spectre : l’énergie est dans la bonne bande, centroïde cohérent', () => {
  const sp = spectrum(sine(1000, 3), SR);
  const top = sp.db.indexOf(Math.max(...sp.db));
  assert.ok(sp.freqs[top] > 800 && sp.freqs[top] < 1250, `bande ${sp.freqs[top]}`);
  assert.ok(Math.abs(sp.centroid - 1000) < 150, `centroïde ${sp.centroid}`);
});

test('Karplus-Strong : hauteur juste à ±8 cents sur toute la tessiture de guitare', () => {
  for (const note of ['C2', 'E2', 'A2', 'D3', 'G3', 'B3', 'E4', 'E5']) {
    const f = midiToFreq(noteToMidi(note));
    const sig = karplusStrong(f, SR, 1.2);
    const est = detectPitch(sig.subarray(4000, 4000 + 8192), SR, { fMin: 40, fMax: 1400 });
    assert.ok(Math.abs(cents(est, f)) < 8, `${note}: attendu ${f.toFixed(2)} Hz, mesuré ${est?.toFixed(2)} Hz`);
  }
});

test('rendu d’accord : fini, normalisé, avec saturation', () => {
  for (const drive of [1, 4]) {
    const c = renderChord([40, 47, 52], SR, { seconds: 1, drive });
    assert.ok(c.every(Number.isFinite));
    const peak = Math.max(...c.map(Math.abs));
    assert.ok(peak > 0.7 && peak <= 0.81, `peak ${peak}`);
  }
});

test('progression : durée = temps + queue', () => {
  const ch = ['Am', 'F'].map((n) => ({ ...parseChord(n), beats: 4 }));
  const out = renderProgression(ch, { tuning: 'dropD', bpm: 120, sr: SR });
  assert.ok(Math.abs(out.length / SR - (4 + 0.6)) < 0.01);
});

function clickTrain(bpm, sec = 24) {
  const out = new Float32Array(SR * sec);
  const step = (60 / bpm) * SR;
  let seed = 3;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 - 0.5; };
  for (let t = 0; t < out.length; t += step) {
    const s = Math.floor(t);
    for (let i = 0; i < 1500 && s + i < out.length; i++) out[s + i] = rnd() * 1.6 * Math.exp(-i / 300);
  }
  return out;
}

test('tempo indicatif : retrouve le BPM (ou son octave) d’un train d’attaques', () => {
  for (const bpm of [75, 100, 140]) {
    const r = estimateTempo(clickTrain(bpm), SR);
    const hit = r.candidates.some((c) => Math.abs(c - bpm) / bpm < 0.025);
    assert.ok(hit, `vrai ${bpm} → estimé ${r.bpm} (candidats ${r.candidates})`);
  }
});

test('tempo : signal sans attaque → pas de faux BPM', () => {
  assert.equal(estimateTempo(new Float32Array(SR * 10), SR).bpm, null);
});

function chordSignal(names, secPer = 2) {
  const parts = names.map((n) => {
    const c = parseChord(n);
    const root = 45 + ((c.rootPc - 9 + 12) % 12); // A2.. pour rester grave
    const out = new Float32Array(SR * secPer);
    for (const i of c.ints) {
      const f = midiToFreq(root + i);
      for (let k = 0; k < out.length; k++) for (let h = 1; h <= 4; h++) out[k] += Math.sin((2 * Math.PI * f * h * k) / SR) / h / c.ints.length;
    }
    return out;
  });
  const total = new Float32Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { total.set(p, o); o += p.length; }
  return total;
}

test('tonalité indicative : La mineur et Do majeur', () => {
  const am = estimateKey(chordSignal(['Am', 'Dm', 'E', 'Am', 'F', 'G', 'Am']), SR);
  assert.equal(am.key.name, 'A mineur');
  const c = estimateKey(chordSignal(['C', 'F', 'G', 'C', 'F', 'G', 'C']), SR);
  assert.equal(c.key.name, 'C majeur');
});

test('tonalité : un riff de power chords en Mi mineur est reconnu', () => {
  const sig = chordSignal(['E5', 'G5', 'A5', 'E5', 'B5', 'C5', 'D5', 'E5']);
  assert.equal(estimateKey(sig, SR).key.tonic, 4);
});
