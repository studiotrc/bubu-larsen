// Événements sonores d'une tablature + rendu hors-ligne (module PUR, utilisable dans Node et le navigateur).
// noteEvents()  : tablature → liste de notes datées (liaisons, bends, glissés, silences qui étouffent…)
// renderEvents(): événements → signal mono. Corde claire : synthèse de corde pincée. Guitare saturée : cordes électriques
//                 jouées deux fois (doublage, légers décalages comme deux prises réelles) puis passées dans le pédalier (audio/guitarRig.js)
// renderClick() : piste de métronome alignée sur la même chronologie
import { TPQ, timeline, notePitch, effectiveTimeSig } from './model.js';
import { karplusStrong, electricString } from '../audio/synth.js';
import { guitarRig } from '../audio/guitarRig.js';
import { midiToFreq } from '../audio/theory.js';

export const MAX_RING = 5; // secondes : une corde qui ne rencontre ni note ni silence se tait après ce délai

export const INSTRUMENTS = [
  { id: 'clean', label: 'CORDE CLAIRE', t60: 2.4, brightness: 0.55, drive: 0, lp: 0 },
  { id: 'drive', label: 'SATURÉ LÉGER', t60: 2.0, brightness: 0.7, drive: 5, lp: 4800 },
  { id: 'heavy', label: 'GUITARE SATURÉE (BIG MUFF)', rig: 'sludge', t60: 6, brightness: 0.75 },
  { id: 'bass', label: 'BASSE', t60: 3.0, brightness: 0.32, drive: 0, lp: 1800 },
  { id: 'synth', label: 'SYNTHÉ (HAUTEURS NETTES)', synth: true, drive: 0, lp: 0 },
];
export const instrumentById = (id) => INSTRUMENTS.find((i) => i.id === id) || INSTRUMENTS[0];

/**
 * Notes datées. t, dur, cut en secondes (vitesse incluse). Champs utiles au rendu :
 * pitch (sonnant), s, f, mi, bi, vel, pm, mute, ghost, harm, legato, bend, release, slide, slideTo, vib
 */
export function noteEvents(tab, { speed = 1 } = {}) {
  const tl = timeline(tab, { speed });
  const evs = [];
  const open = new Map(); // corde → dernière note encore tenue
  const rests = [];       // dates de début des silences (étouffent tout)
  const damps = [];       // temps joués entièrement en P.M. : la paume étouffe aussi les cordes qui sonnaient encore
  for (const e of tl.beats) {
    const b = e.beat;
    if (b.rest || !b.notes.length) { rests.push(e.t0); open.clear(); continue; }
    if (b.notes.every((n) => n.pm && !n.tie)) damps.push({ t: e.t0, strings: new Set(b.notes.map((n) => n.s)) });
    const spt = e.dur / e.ticks;
    const strum = b.strum === 'up' ? -1 : b.strum === 'down' ? 1 : 0;
    const order = [...b.notes].sort((a, c) => (strum < 0 ? c.s - a.s : a.s - c.s));
    order.forEach((n, k) => {
      const prev = open.get(n.s);
      if (n.tie && prev) { prev.dur += e.dur; prev.tdur += e.ticks; return; }
      const legato = !!(prev && (prev.link || prev.slide === 'to'));
      if (prev?.slide === 'to') prev.slideTo = notePitch(tab, n);
      const base = { t: e.t0 + (strum ? k * 0.006 : 0), dur: e.dur, tk: e.abs, tdur: e.ticks, pitch: notePitch(tab, n), s: n.s, f: n.f, mi: e.mi, bi: e.bi, pass: e.pass };
      const vel = n.ghost ? 0.4 : n.tap ? 0.7 : legato ? 0.6 : n.harm ? 0.75 : 0.95;
      const ev = { ...base, vel, pm: !!n.pm, mute: !!n.mute, ghost: !!n.ghost, harm: n.harm || null, legato, link: n.link || null, slide: n.slide || null,
        bend: n.bend?.to || 0, release: n.bend?.release ?? null, vib: !!n.vib };
      if (n.trem) {
        const step = 12 * spt; // répétition en doubles-croches
        for (let t = 0, i = 0; t < e.dur - 1e-6; t += step, i++) {
          evs.push({ ...ev, t: e.t0 + t, tk: e.abs + Math.round(t / spt), tdur: Math.min(12, e.ticks - Math.round(t / spt)), dur: Math.min(step, e.dur - t), vel: ev.vel * (i ? 0.85 : 1), vib: false, bend: 0 });
        }
        open.set(n.s, evs[evs.length - 1]);
        return;
      }
      evs.push(ev);
      open.set(n.s, ev);
    });
  }
  // coupures : prochaine note de la même corde, prochain silence, ou durée maximale
  const byString = new Map();
  for (const ev of evs) { (byString.get(ev.s) || byString.set(ev.s, []).get(ev.s)).push(ev); }
  for (const list of byString.values()) {
    list.sort((a, c) => a.t - c.t);
    list.forEach((ev, i) => {
      const next = list[i + 1];
      let cut = ev.t + MAX_RING;
      // regratter la même corde : le médiator l'étouffe un instant avant de la relancer (quelques ms de silence)
      if (next && next.t > ev.t) cut = Math.min(cut, next.legato ? next.t + 0.03 : next.t - Math.min(0.008, 0.2 * (next.t - ev.t)));
      const r = rests.find((x) => x > ev.t + 1e-6);
      if (r != null) cut = Math.min(cut, r);
      const dmp = damps.find((d) => d.t > ev.t + 1e-6 && !d.strings.has(ev.s));
      if (dmp) cut = Math.min(cut, dmp.t + 0.02);
      if (ev.pm) cut = Math.min(cut, ev.t + Math.max(0.12, ev.dur * 0.9));
      if (ev.mute) cut = Math.min(cut, ev.t + 0.07);
      ev.cut = Math.max(ev.t + 0.03, cut);
    });
  }
  evs.sort((a, c) => a.t - c.t || a.pitch - c.pitch);
  return { events: evs, total: tl.total, timeline: tl };
}

// ---------- rendu ----------
const bufCache = new Map();
function noteBuffer(pitch, sr, inst, kind) {
  const key = `${pitch}|${sr}|${inst.id}|${kind}`;
  let b = bufCache.get(key);
  if (b) return b;
  if (bufCache.size > 260) bufCache.clear();
  const f = midiToFreq(pitch);
  if (inst.synth) {
    const n = Math.floor(sr * 3);
    b = new Float32Array(n);
    const w = (2 * Math.PI * f) / sr;
    for (let i = 0; i < n; i++) {
      const env = Math.exp(-i / (sr * 1.2));
      b[i] = env * (Math.sin(w * i) + 0.35 * Math.sin(2 * w * i) + 0.18 * Math.sin(3 * w * i)) / 1.5;
    }
  } else if (inst.rig) {
    const t60 = kind === 'mute' ? 0.06 : kind === 'pm' ? 0.35 : inst.t60;
    b = electricString(f, sr, kind === 'mute' ? 0.3 : kind === 'pm' ? 1.2 : MAX_RING + 0.5, { t60, brightness: kind === 'pm' ? 0.5 : kind === 'harm' ? 0.95 : inst.brightness, seed: 3 + (kind === 'pm' ? 1 : 0) });
  } else {
    const t60 = kind === 'mute' ? 0.07 : kind === 'pm' ? 0.3 : inst.t60;
    b = karplusStrong(f, sr, 3, { t60, brightness: kind === 'harm' ? 0.95 : kind === 'mute' ? 1 : inst.brightness, seed: 3 });
  }
  bufCache.set(key, b);
  return b;
}

function pitchCurve(ev, secs) {
  // décalage de hauteur (demi-tons) en fonction du temps relatif à t, pour bends / glissés / vibrato
  const dur = Math.max(0.05, ev.dur);
  return (t) => {
    let d = 0;
    if (ev.bend) {
      const up = Math.min(0.25 * dur, 0.18), rel = ev.release != null ? 0.7 * dur : Infinity;
      if (t < up) d = ev.bend * (t / up);
      else if (t < rel) d = ev.bend;
      else if (t < rel + 0.12) d = ev.bend + ((ev.release - ev.bend) * (t - rel)) / 0.12;
      else d = ev.release;
    }
    if (ev.slideTo != null) { const s0 = dur * 0.7; if (t > s0) d += Math.min(1, (t - s0) / (dur * 0.3)) * (ev.slideTo - ev.pitch); }
    if (ev.slide === 'in') d += -4 * Math.max(0, 1 - t / 0.12);
    if (ev.slide === 'out-up') d += 6 * Math.max(0, (t - (dur - 0.15)) / 0.15);
    if (ev.slide === 'out-down') d -= 6 * Math.max(0, (t - (dur - 0.15)) / 0.15);
    if (ev.vib && t > dur * 0.25) d += 0.28 * Math.sin(2 * Math.PI * 5.5 * (t - dur * 0.25)) * Math.min(1, (t - dur * 0.25) / 0.2);
    return d;
  };
}
const needsCurve = (ev) => ev.bend || ev.slideTo != null || ev.slide === 'in' || ev.slide === 'out-up' || ev.slide === 'out-down' || ev.vib;

function jitterRnd(seed) { let a = seed >>> 0 || 1; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** Cordes seules, ajoutées dans out. take : { jitter (s), detune (demi-tons), gain, seed } pour simuler une prise humaine. */
function renderStrings(events, sr, inst, out, { lead, wrap }, take = null) {
  const fade = Math.floor(sr * 0.015);
  const rnd = take ? jitterRnd(take.seed) : null;
  for (const ev of events) {
    const kind = ev.mute ? 'mute' : ev.pm ? 'pm' : ev.harm ? 'harm' : 'n';
    const src = noteBuffer(ev.pitch, sr, inst, kind);
    const dt = take ? (rnd() * 2 - 1) * take.jitter : 0;
    const start = Math.floor((lead + ev.t + dt) * sr);
    const nOut = Math.floor((ev.cut - ev.t) * sr);
    const gain = ev.vel * (ev.legato ? 0.9 : 1) * (take ? take.gain * (0.92 + 0.08 * rnd()) : 1);
    const curve = needsCurve(ev) ? pitchCurve(ev) : null;
    const base = take ? 2 ** (take.detune / 12) : 1;
    let pos = 0;
    for (let i = 0; i < nOut; i++) {
      let rate = base;
      if (curve) rate *= 2 ** (curve(i / sr) / 12);
      const ip = Math.floor(pos);
      if (ip + 1 >= src.length) break;
      const fr = pos - ip;
      let v = src[ip] * (1 - fr) + src[ip + 1] * fr;
      const tailLeft = nOut - i;
      if (tailLeft < fade) v *= tailLeft / fade;
      if (ev.legato && i < fade) v *= 0.5 + (0.5 * i) / fade;
      let idx = start + i;
      if (idx < 0) { pos += rate; continue; }
      if (idx >= out.length) { if (!wrap) break; const l0 = Math.floor(lead * sr); idx = l0 + ((idx - l0) % Math.max(1, out.length - l0)); }
      out[idx] += v * gain;
      pos += rate;
    }
  }
}

/**
 * events → Float32Array mono. opts: { instrument, rig (chaîne de guitarRig, remplace celle de l'instrument), lead (s de silence au début),
 * length (s, sinon calculé), wrap (queue ramenée au début : boucle), level }
 */
export function renderEvents(events, sr, { instrument = 'clean', rig = null, lead = 0, length = null, wrap = false, level = 0.85, tail = 1.2, double = true } = {}) {
  const inst = instrumentById(rig && !instrumentById(instrument).rig ? 'heavy' : instrument);
  const end = events.reduce((m, e) => Math.max(m, e.cut), 0);
  const total = Math.ceil(sr * (length ?? lead + end + tail));
  const out = new Float32Array(Math.max(1, total));
  if (inst.rig) {
    // deux prises doublées, comme une guitare rythmique enregistrée deux fois : épaisseur et léger flou naturel
    renderStrings(events, sr, inst, out, { lead, wrap }, { seed: 11, jitter: 0.004, detune: -0.03, gain: 1 });
    if (double) renderStrings(events, sr, inst, out, { lead, wrap }, { seed: 29, jitter: 0.006, detune: 0.04, gain: 0.9 });
    return guitarRig(out, sr, rig || inst.rig, { level });
  }
  renderStrings(events, sr, inst, out, { lead, wrap });
  if (inst.drive > 0) {
    const d = inst.drive, norm = Math.tanh(d);
    let peak = 0;
    for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
    const pre = peak > 0 ? 1 / peak : 1;
    for (let i = 0; i < out.length; i++) out[i] = Math.tanh(d * out[i] * pre) / norm;
    if (inst.lp) { const a = Math.exp((-2 * Math.PI * inst.lp) / sr); let y = 0; for (let i = 0; i < out.length; i++) { y = (1 - a) * out[i] + a * y; out[i] = y; } }
  } else if (inst.lp) { const a = Math.exp((-2 * Math.PI * inst.lp) / sr); let y = 0; for (let i = 0; i < out.length; i++) { y = (1 - a) * out[i] + a * y; out[i] = y; } }
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  if (peak > 0) { const g = level / peak; for (let i = 0; i < out.length; i++) out[i] *= g; }
  return out;
}

/** Temps du métronome : [{ t, accent }] à partir de la chronologie (tempo et chiffrage par mesure, vitesse comprise). */
export function clickTimes(tab, { speed = 1 } = {}) {
  const tl = timeline(tab, { speed });
  const times = [];
  for (const m of tl.measures) {
    const ts = effectiveTimeSig(tab, m.mi);
    const beatSec = (60 / (m.tempo * speed)) * (4 / ts[1]);
    for (let k = 0; k < ts[0]; k++) times.push({ t: m.t0 + k * beatSec, accent: k === 0 });
  }
  return { times, total: tl.total, timeline: tl };
}

export function renderClick(times, sr, { lead = 0, length, countIn = null } = {}) {
  const all = [...times];
  if (countIn) for (const c of countIn) all.push({ t: c.t - lead, accent: c.accent });
  const n = Math.ceil(sr * length);
  const out = new Float32Array(Math.max(1, n));
  for (const c of all) {
    const start = Math.floor((lead + c.t) * sr);
    const f = c.accent ? 2200 : 1500, len = Math.floor(sr * 0.035);
    for (let i = 0; i < len && start + i < n; i++) if (start + i >= 0) out[start + i] += Math.sin((2 * Math.PI * f * i) / sr) * Math.exp(-i / (sr * 0.008)) * 0.7;
  }
  return out;
}

export { TPQ };
