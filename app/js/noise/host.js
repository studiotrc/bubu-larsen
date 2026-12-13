// HÔTE AUDIO du Noise Generator (thread principal) : possède le modèle de l'état (une instance d'Engine « miroir » qui ne traite pas
// d'audio), applique chaque opération au miroir ET à l'AudioWorklet, et relaie mesures / événements. Sans AudioWorklet, le miroir
// traite lui-même l'audio via un ScriptProcessor (repli). Rendus hors ligne (export, loop, mutation) : Engine.fromJSON(...).render().
import { Engine } from './engine.js';
import { encodeWav } from '../audio/encode.js';
import { resample } from './resample.js';

const CALLS = ['addSource', 'removeSource', 'addFx', 'removeFx', 'moveFx', 'setParam', 'setFx', 'setSource', 'setSample', 'setMacro', 'addMacroTarget', 'setMaster', 'setBpm', 'setBypass'];

export class NoiseHost {
  constructor() { this.model = new Engine(48000, 1); this.ctx = null; this.node = null; this.listeners = new Set(); this.viz = null; this.running = false; this.mode = 'idle'; this.stream = null; this.pending = new Map(); this.token = 1; this.panicked = false; this.error = null; this.samples = new Map(); }
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(e) { for (const fn of this.listeners) { try { fn(e); } catch { /* écouteur défaillant : ignoré */ } } }
  get state() { return this.model.toJSON(); }
  /** Démarre le contexte audio (à appeler depuis un geste utilisateur). */
  async start() {
    if (this.ctx) { if (this.ctx.state === 'suspended') await this.ctx.resume(); this.running = true; return; }
    const AC = window.AudioContext || window.webkitAudioContext; this.ctx = new AC({ latencyHint: 'interactive' });
    const sr = this.ctx.sampleRate; const st = this.model.toJSON(); this.model = Engine.fromJSON(st, sr); this._restoreSamples(this.model, false);
    if (this.ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      try {
        await this.ctx.audioWorklet.addModule(new URL('./noise-worklet.js', import.meta.url).href);
        this.node = new AudioWorkletNode(this.ctx, 'bubu-noise', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
        this.node.port.onmessage = (e) => this.onMsg(e.data); this.node.connect(this.out()); this.mode = 'worklet';
        this.node.port.postMessage({ t: 'load', state: this.model.toJSON() }); this._restoreSamples(this.model, true);
        if (this.model.panicked) this.node.port.postMessage({ t: 'call', method: 'panic', args: ['conservé'] });
      } catch (err) { this.error = err; this.node = null; }
    }
    if (!this.node) { // repli : traitement sur le thread principal
      const sp = this.ctx.createScriptProcessor(1024, 2, 2); const m = this.model; let t = 0;
      sp.onaudioprocess = (ev) => { m.process(ev.outputBuffer.getChannelData(0), ev.outputBuffer.getChannelData(1), 1024, ev.inputBuffer.getChannelData(0), ev.inputBuffer.getChannelData(1)); if (++t % 2 === 0) this.onMsg({ t: 'viz', viz: m.viz(), events: m.takeEvents() }); };
      sp.connect(this.out()); this.node = sp; this.mode = 'script';
    }
    this.running = true; this.emit({ type: 'started', mode: this.mode });
  }
  /** Analyseur (mesures RÉELLES de la sortie) branché entre le moteur et la sortie audio. */
  out() { this.analyser = this.ctx.createAnalyser(); this.analyser.fftSize = 8192; this.analyser.smoothingTimeConstant = 0.35; this.analyser.minDecibels = -110; this.analyser.maxDecibels = -10; this.analyser.connect(this.ctx.destination); return this.analyser; }
  onMsg(m) {
    if (m.t === 'viz') { this.viz = m.viz; this.panicked = !!m.viz.meters.panicked; this.emit({ type: 'viz', viz: m.viz }); for (const ev of m.events || []) { if (ev.type === 'runaway' || ev.type === 'panic') { this.panicked = true; this.mirrorPanic(ev.reason); } this.emit({ type: 'event', event: ev }); } }
    else if (m.t === 'reply') { const r = this.pending.get(m.token); if (r) { this.pending.delete(m.token); r(m.value); } }
    else if (m.t === 'state') { const r = this.pending.get(m.token); if (r) { this.pending.delete(m.token); r(m.state); } }
    else if (m.t === 'error') this.emit({ type: 'error', message: m.message });
  }
  mirrorPanic() { if (!this.model.panicked) { this.model.panicked = true; this.model.pt = 0; } this.emit({ type: 'panic' }); }
  post(msg) { if (this.mode === 'worklet') this.node.port.postMessage(msg); }
  /** Applique une opération du moteur (miroir + worklet). addFx / addSource renvoient l'identifiant créé. */
  call(method, ...args) {
    if (!CALLS.includes(method)) throw new Error('opération inconnue : ' + method);
    let res; if (method === 'addFx' || method === 'addSource') { const [type, opts = {}] = args; res = this.model[method](type, opts); args = [type, { ...opts, id: res }]; }
    else res = this.model[method](...args);
    if (method === 'setSample') this.samples.set(args[0], { L: args[1], R: args[2] || args[1], loop: args[3] !== false, rate: this.model.sr });
    if (method === 'removeSource') this.samples.delete(args[0]);
    if (this.mode === 'worklet') this.post({ t: 'call', method, args: args.map((a) => (a instanceof Float32Array ? a : a)) });
    this.emit({ type: 'change', method }); return res;
  }
  /** Charge un échantillon { L, R, sr } dans une source « sample » en le ramenant à la fréquence du moteur (sinon il serait joué trop vite ou trop lent). */
  loadSample(id, d) { const sr = this.model.sr; this.call('setSample', id, resample(d.L, d.sr || sr, sr), resample(d.R || d.L, d.sr || sr, sr), true); }
  /** Remet les échantillons dans un moteur reconstruit depuis l'état (l'état JSON ne contient pas l'audio) ; `push` : relayer au worklet. */
  _restoreSamples(e, push) {
    for (const s of e.sources) { const m = s.type === 'sample' && this.samples.get(s.id); if (!m) continue; const L = m.rate === e.sr ? m.L : resample(m.L, m.rate, e.sr), R = m.rate === e.sr ? m.R : resample(m.R, m.rate, e.sr); e.setSample(s.id, L, R, m.loop); if (push) this.post({ t: 'call', method: 'setSample', args: [s.id, L, R, m.loop] }); }
  }
  /** Appel de nœud avec réponse (ex. snapshot du Feedback Lab). */
  nodeAsk(id, method, ...args) {
    if (this.mode !== 'worklet') { const s = this.model.slot(id); return Promise.resolve(s?.node?.[method] ? s.node[method](...args) : null); }
    return new Promise((res) => { const token = this.token++; this.pending.set(token, res); this.post({ t: 'node', id, method, args, reply: token }); setTimeout(() => { if (this.pending.delete(token)) res(null); }, 2000); });
  }
  modOp(op, a = {}) {
    const e = this.model; if (op === 'add') e.mod.addSource(a.id, a.type, a.params); else if (op === 'remove') e.mod.removeSource(a.id); else if (op === 'route') e.mod.route(a.src, a.slot, a.param, a.amount); else if (op === 'unroute') e.mod.unroute(a.src, a.slot, a.param); else if (op === 'set') e.mod.sources.get(a.id)?.set(a.param, a.value);
    this.post({ t: 'mod', op, ...a }); this.emit({ type: 'change', method: 'mod' });
  }
  /** Appelle une méthode d'un nœud (Feedback Lab : trigger, stop, resume, kill ; Spectral : setMask…). */
  nodeCall(id, method, ...args) { const s = this.model.slot(id); if (s?.node?.[method]) s.node[method](...args); this.post({ t: 'node', id, method, args }); }
  /** Charge un état complet (preset, tirage aléatoire…). Conserve l'état de panique. */
  load(state) { const p = this.model.panicked; this.model = Engine.fromJSON(JSON.parse(JSON.stringify(state)), this.ctx ? this.ctx.sampleRate : 48000); this._restoreSamples(this.model, false); if (p) { this.model.panicked = true; this.model.pt = 0; } this.post({ t: 'load', state: this.model.toJSON() }); this._restoreSamples(this.model, true); this.emit({ type: 'change', method: 'load' }); if (this.mode === 'script' && this.node) { /* le miroir est l'instance qui joue : rebranchement */ const m = this.model; this.node.onaudioprocess = (ev) => m.process(ev.outputBuffer.getChannelData(0), ev.outputBuffer.getChannelData(1), 1024, ev.inputBuffer.getChannelData(0), ev.inputBuffer.getChannelData(1)); } }
  /** ARRÊT D'URGENCE : coupe tout (descente en quelques ms, remise à zéro) ; resume() relance. */
  panic() { this.model.panic('manuel'); this.post({ t: 'call', method: 'panic', args: ['manuel'] }); this.panicked = true; this.emit({ type: 'panic' }); }
  resume() { this.model.resume(); this.post({ t: 'call', method: 'resume', args: [] }); this.panicked = false; this.emit({ type: 'resume' }); }
  async suspend() { if (this.ctx && this.ctx.state === 'running') await this.ctx.suspend(); this.running = false; }
  async setSampleFromBuffer(srcId, audioBuffer) { const L = audioBuffer.getChannelData(0), R = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : L; this.call('setSample', srcId, Float32Array.from(L), Float32Array.from(R), true); }
  async startMic() {
    await this.start(); this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    this.micNode = this.ctx.createMediaStreamSource(this.stream); this.micNode.connect(this.node); return true;
  }
  stopMic() { try { this.micNode?.disconnect(); this.stream?.getTracks().forEach((t) => t.stop()); } catch { /* déjà arrêté */ } this.micNode = null; this.stream = null; }
  /** Rend hors ligne l'état courant (async, par tranches pour ne pas figer l'interface). */
  async renderOffline(seconds, { tail = 2, sr = 48000, onProgress } = {}) {
    const e = Engine.fromJSON(this.model.toJSON(), sr); this._restoreSamples(e, false); e.panicked = false; e.pt = 1; e.pg = 1; e.byp = e.bypT = 0; const n = Math.round((seconds + tail) * sr), L = new Float32Array(n), R = new Float32Array(n);
    for (const f of e.chain) f.node.snap?.();
    for (let o = 0; o < n; o += 8192) { const m = Math.min(8192, n - o); e.process(L.subarray(o, o + m), R.subarray(o, o + m), m); onProgress?.(o / n); await new Promise((r) => setTimeout(r, 0)); }
    return { L, R, sr };
  }
  async destroy() { this.stopMic(); try { this.node?.disconnect(); await this.ctx?.close(); } catch { /* fermé */ } this.ctx = null; this.node = null; this.running = false; this.mode = 'idle'; }
}

/** Boucle sans couture : la queue (au-delà de `seconds`) est fondue sur le début. */
export function makeLoop({ L, R, sr }, seconds) {
  const n = Math.round(seconds * sr), tail = L.length - n; if (tail <= 0) return { L: L.slice(0, n), R: R.slice(0, n), sr };
  const oL = L.slice(0, n), oR = R.slice(0, n), x = Math.min(tail, n >> 1);
  for (let i = 0; i < x; i++) { const t = i / x, a = Math.cos(t * Math.PI / 2), b = Math.sin(t * Math.PI / 2); oL[i] = L[i] * b + L[n + i] * a; oR[i] = R[i] * b + R[n + i] * a; }
  return { L: oL, R: oR, sr };
}
export const toWav = ({ L, R, sr }, bits = 16) => new Blob([encodeWav([L, R], sr, { bits })], { type: 'audio/wav' });
