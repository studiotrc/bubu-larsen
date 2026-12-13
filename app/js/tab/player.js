// Lecteur de tablature (navigateur) : rend la tablature en audio (events.js), la joue via Web Audio et expose la position pour le curseur.
// Contrôles : vitesse, boucle sur des mesures, métronome (piste séparée, activable en direct), compte préalable, instrument, reprise à une mesure.
import { audioContext } from '../audio/synth.js';
import { noteEvents, renderEvents, clickTimes, renderClick, instrumentById } from './events.js';
import { slice, effectiveTimeSig, midiNote, notePitch } from './model.js';

const LEAD_IN = 0.06;

export function createPlayer({ getTab, onState = () => {}, onEnd = () => {}, onLoop = () => {} } = {}) {
  const st = { playing: false, speed: 1, instrument: 'clean', metronome: false, countIn: false, loop: null, plan: null, startedAt: 0, resume: 0, nodes: [], loops: 0, buildMs: 0 };
  let ctx = null, clickGain = null, dirty = true, timer = null;

  function build() {
    const t0 = performance.now();
    ctx = audioContext();
    const tab = getTab();
    let sub = tab, base = 0;
    if (st.loop) {
      const from = Math.max(0, Math.min(st.loop.from, tab.measures.length - 1)), to = Math.max(from, Math.min(st.loop.to, tab.measures.length - 1));
      sub = slice(tab, from, to);
      for (const m of sub.measures) { delete m.repeatStart; delete m.repeatEnd; delete m.ending; }
      base = from;
    }
    const sr = ctx.sampleRate;
    const { events, total, timeline } = noteEvents(sub, { speed: st.speed });
    const clicks = clickTimes(sub, { speed: st.speed });
    let lead = 0, countIn = null;
    if (st.countIn) {
      const ts = effectiveTimeSig(sub, 0), tempo = timeline.measures[0]?.tempo || tab.tempo || 120;
      const beat = (60 / (tempo * st.speed)) * (4 / ts[1]);
      lead = beat * ts[0];
      countIn = Array.from({ length: ts[0] }, (_, k) => ({ t: k * beat, accent: k === 0 }));
      countIn = countIn.map((c) => ({ ...c, t: c.t - 0 }));
    }
    const len = lead + total + (st.loop ? 0 : 1.4);
    const pcm = renderEvents(events, sr, { instrument: st.instrument, lead, length: len, wrap: !!st.loop });
    const clk = renderClick(clicks.times, sr, { lead, length: len, countIn: countIn ? countIn.map((c) => ({ ...c, t: c.t })) : null });
    const mk = (data) => { const b = ctx.createBuffer(1, data.length, sr); b.copyToChannel(data, 0); return b; };
    st.plan = { sub, base, timeline, total, lead, tabBuf: mk(pcm), clickBuf: mk(clk), len };
    st.buildMs = performance.now() - t0;
    dirty = false;
  }

  function killNodes() {
    for (const n of st.nodes) { try { n.onended = null; n.stop(); } catch { /* déjà arrêté */ } try { n.disconnect(); } catch { /* ok */ } }
    st.nodes = [];
  }

  function startAt(seconds) { // seconds : position dans la tablature (≥ 0), 0 = début (avec compte préalable)
    killNodes();
    if (dirty || !st.plan) build();
    const p = st.plan;
    const bufOff = seconds > 0 ? p.lead + Math.min(seconds, Math.max(0, p.total - 0.01)) : 0;
    const when = ctx.currentTime + LEAD_IN;
    const master = ctx.createGain(); master.gain.value = 0.9; master.connect(ctx.destination);
    clickGain = ctx.createGain(); clickGain.gain.value = st.metronome || (st.countIn && seconds === 0) ? 1 : 0; clickGain.connect(master);
    const a = ctx.createBufferSource(); a.buffer = p.tabBuf; a.connect(master);
    const c = ctx.createBufferSource(); c.buffer = p.clickBuf; c.connect(clickGain);
    for (const s of [a, c]) { if (st.loop) { s.loop = true; s.loopStart = p.lead; s.loopEnd = p.lead + p.total; } s.start(when, bufOff); }
    if (!st.loop) a.onended = () => { if (st.playing && st.nodes.includes(a)) { stop(); onEnd(); } };
    st.nodes = [a, c, master, clickGain];
    st.startedAt = when - bufOff;
    st.playing = true; st.loops = 0;
    // la piste de clic reste muette après le compte préalable si le métronome est coupé
    if (!st.metronome && st.countIn && seconds === 0) clickGain.gain.setValueAtTime(0, when + p.lead);
    onState(api.state());
    clearInterval(timer);
    timer = setInterval(() => { // détection des tours de boucle (la source tourne seule)
      if (!st.playing || !st.loop) return;
      const n = Math.floor((ctx.currentTime - st.startedAt - st.plan.lead) / st.plan.total);
      if (n > st.loops && n > 0) { st.loops = n; onLoop(n); }
    }, 60);
  }

  function stop() {
    killNodes(); clearInterval(timer);
    const was = st.playing;
    st.playing = false; st.resume = 0;
    if (was) onState(api.state());
  }

  /** Position en secondes dans le plan courant (négative pendant le compte préalable). */
  function posSec() {
    if (!st.plan) return 0;
    let e = ctx.currentTime - st.startedAt;
    if (e < 0) e = 0;
    if (st.loop) { if (e > st.plan.lead + st.plan.total) e = st.plan.lead + ((e - st.plan.lead) % st.plan.total); }
    return Math.min(e - st.plan.lead, st.plan.total);
  }

  /** { mi, bi, frac, t } du temps joué en ce moment, ou null à l'arrêt. */
  function where(sec = posSec()) {
    const p = st.plan;
    if (!p) return null;
    const bs = p.timeline.beats;
    if (sec < 0) return { mi: p.base + (bs[0]?.mi ?? 0), bi: -1, frac: 0, t: sec, countIn: true };
    let lo = 0, hi = bs.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (bs[mid].t0 <= sec) lo = mid; else hi = mid - 1; }
    const b = bs[lo];
    if (!b) return null;
    return { mi: p.base + b.mi, bi: b.bi, frac: Math.max(0, Math.min(0.999, (sec - b.t0) / b.dur)), t: sec, pass: b.pass };
  }

  const api = {
    state: () => ({ playing: st.playing, paused: !st.playing && st.resume > 0, speed: st.speed, instrument: st.instrument, metronome: st.metronome, countIn: st.countIn, loop: st.loop, buildMs: st.buildMs }),
    play(fromMi = null) {
      ctx = audioContext();
      let off = st.resume;
      if (fromMi != null) { dirty = true; if (st.loop) off = 0; }
      if (dirty || !st.plan) build();
      if (fromMi != null && !st.loop) { const m = st.plan.timeline.measures.find((x) => x.mi === fromMi); off = m ? m.t0 : 0; }
      startAt(off);
    },
    pause() { if (!st.playing) return; st.resume = Math.max(0, posSec()); killNodes(); clearInterval(timer); st.playing = false; onState(api.state()); },
    toggle(fromMi = null) { st.playing ? api.pause() : api.play(fromMi); },
    stop,
    /** À appeler quand la tablature change : le rendu est refait (immédiatement si on joue, en conservant la position). */
    invalidate() { dirty = true; if (st.playing) api.rebuildHere(); else st.resume = 0; },
    rebuildHere() {
      const w = where();
      const was = st.playing;
      const mi = w?.mi, bi = w?.bi ?? 0;
      dirty = true; build();
      if (!was) return;
      const hit = st.plan.timeline.beats.find((b) => b.mi === (mi - st.plan.base) && b.bi >= bi) || st.plan.timeline.beats[0];
      startAt(hit ? hit.t0 : 0);
    },
    set(opts) {
      const changed = ['speed', 'instrument', 'countIn'].some((k) => opts[k] !== undefined && opts[k] !== st[k]) || ('loop' in opts && JSON.stringify(opts.loop) !== JSON.stringify(st.loop));
      if (opts.metronome !== undefined) { st.metronome = !!opts.metronome; if (st.playing && clickGain) clickGain.gain.setTargetAtTime(st.metronome ? 1 : 0, ctx.currentTime, 0.01); }
      for (const k of ['speed', 'instrument', 'countIn']) if (opts[k] !== undefined) st[k] = opts[k];
      if ('loop' in opts) st.loop = opts.loop;
      if (changed) { dirty = true; if (st.playing) api.rebuildHere(); else st.resume = 0; }
      onState(api.state());
    },
    where, posSec, get plan() { return st.plan; },
    destroy() { stop(); },
  };
  return api;
}

/** Écoute immédiate de notes (clic sur le manche / saisie) : [{ s, f }] sur une tablature. */
export async function audition(tab, notes, { instrument = 'clean', strumMs = 7 } = {}) {
  const ctx = audioContext();
  const sr = ctx.sampleRate;
  const evs = [...notes].sort((a, b) => a.s - b.s).map((n, i) => ({ t: (strumMs / 1000) * i, dur: 1.2, cut: 1.6 + (strumMs / 1000) * i, pitch: notePitch(tab, n), s: n.s, f: n.f, vel: n.ghost ? 0.4 : 0.95, pm: !!n.pm, mute: !!n.mute, harm: n.harm || null, legato: false, bend: n.bend?.to || 0, release: n.bend?.release ?? null, vib: !!n.vib, slide: null, slideTo: null }));
  if (!evs.length) return;
  const pcm = renderEvents(evs, sr, { instrument, length: 2.2, level: 0.8 });
  const b = ctx.createBuffer(1, pcm.length, sr); b.copyToChannel(pcm, 0);
  const src = ctx.createBufferSource(); src.buffer = b; src.connect(ctx.destination); src.start();
  return src;
}
export { instrumentById, midiNote };
