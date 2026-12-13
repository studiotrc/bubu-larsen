// Synthèse d'écoute (Karplus-Strong accordé finement) pour auditionner accords et progressions.
// Ce n'est PAS un simulateur d'ampli : c'est un moyen de vérifier une harmonie, rien de plus.
import { midiToFreq, chordVoicing, tuningMidis } from './theory.js';

function prng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

/** Corde pincée : ligne à retard + filtre passe-bas + passe-tout (accordage fractionnaire). */
export function karplusStrong(freq, sr, seconds, { t60 = 2.5, brightness = 0.6, seed = 1 } = {}) {
  const len = Math.floor(sr * seconds);
  const out = new Float32Array(len);
  const P = sr / freq - 0.5;
  let N = Math.floor(P);
  let frac = P - N;
  if (frac < 0.1) { N -= 1; frac += 1; }
  const C = (1 - frac) / (1 + frac);
  const decay = Math.pow(0.001, 1 / (freq * t60));
  const rnd = prng(seed + Math.round(freq * 100));
  const buf = new Float32Array(N);
  let prev = 0;
  for (let i = 0; i < N; i++) { const x = rnd() * 2 - 1; prev = brightness * x + (1 - brightness) * prev; buf[i] = prev; }
  let idx = 0, prevX = 0, apIn = 0, apOut = 0;
  for (let i = 0; i < len; i++) {
    const x = buf[idx];
    out[i] = x;
    const lp = decay * 0.5 * (x + prevX);
    prevX = x;
    const ap = C * (lp - apOut) + apIn;
    apIn = lp; apOut = ap;
    buf[idx] = ap;
    if (++idx >= N) idx = 0;
  }
  return out;
}

function softClip(buf, drive) {
  if (drive <= 1) return;
  const norm = Math.tanh(drive);
  for (let i = 0; i < buf.length; i++) buf[i] = Math.tanh(drive * buf[i]) / norm;
}
function lowPass(buf, sr, fc) {
  const a = Math.exp((-2 * Math.PI * fc) / sr);
  let y = 0;
  for (let i = 0; i < buf.length; i++) { y = (1 - a) * buf[i] + a * y; buf[i] = y; }
}

/** midis: notes MIDI, de la grave à l'aiguë. Retourne un Float32Array mono. */
export function renderChord(midis, sr = 44100, { seconds = 2, strumMs = 14, t60 = 2.2, drive = 1, muted = false, level = 0.8 } = {}) {
  const out = new Float32Array(Math.floor(sr * seconds));
  midis.forEach((m, i) => {
    const off = Math.floor((sr * strumMs * i) / 1000);
    const s = karplusStrong(midiToFreq(m), sr, seconds - off / sr, { t60: muted ? 0.18 : t60, seed: 7 + i });
    for (let k = 0; k < s.length; k++) out[off + k] += s[k] / Math.sqrt(midis.length);
  });
  if (drive > 1) { softClip(out, drive * 3); lowPass(out, sr, 4500); }
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  if (peak > 0) for (let i = 0; i < out.length; i++) out[i] *= level / peak;
  return out;
}

/** chords: [{ rootPc, ints, beats }] -> signal mono. */
export function renderProgression(chords, { tuning = 'standard', bpm = 80, sr = 44100, drive = 1, muted = false } = {}) {
  const midis = tuningMidis(tuning);
  const beat = 60 / bpm;
  const tail = 0.6;
  const total = chords.reduce((s, c) => s + (c.beats || 4) * beat, 0) + tail;
  const out = new Float32Array(Math.floor(sr * total));
  let t = 0;
  for (const c of chords) {
    const dur = (c.beats || 4) * beat + tail;
    const buf = renderChord(chordVoicing(midis, c.ints, c.rootPc), sr, { seconds: dur, drive, muted, t60: 1.8 });
    const off = Math.floor(sr * t);
    for (let i = 0; i < buf.length && off + i < out.length; i++) out[off + i] += buf[i];
    t += (c.beats || 4) * beat;
  }
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  if (peak > 0) for (let i = 0; i < out.length; i++) out[i] *= 0.8 / peak;
  return out;
}

// ---------- lecture (navigateur) ----------
let sharedCtx = null;
export function audioContext() {
  const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!sharedCtx || sharedCtx.state === 'closed') sharedCtx = new Ctx();
  if (sharedCtx.state === 'suspended') sharedCtx.resume();
  return sharedCtx;
}

let current = null;
export function stopSynth() { try { current?.stop(); } catch { /* déjà arrêté */ } current = null; }

export function playFloat(data, sr = 44100) {
  stopSynth();
  const ctx = audioContext();
  const ab = ctx.createBuffer(1, data.length, sr);
  ab.copyToChannel(data, 0);
  const src = ctx.createBufferSource();
  src.buffer = ab;
  src.connect(ctx.destination);
  const ended = new Promise((r) => { src.onended = r; });
  src.start();
  current = src;
  return { stop: stopSynth, ended, duration: data.length / sr };
}
