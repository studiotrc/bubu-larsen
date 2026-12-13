// MOTEUR DU NOISE GENERATOR — graphe : sources (mixées) → chaîne modulaire (série / parallèle) → macros de repli → master → limiteur réel → sortie.
// JavaScript pur : identique dans Node (rendu hors ligne, tests, mutations) et dans l'AudioWorklet (temps réel).
//
// Sécurité (testée) :
//  - limiteur de sortie à anticipation (plafond réglable) : |sortie| ≤ plafond, toujours ;
//  - panic() : descente du gain en quelques ms puis remise à zéro complète (sources, chaîne, modulation, limiteur) ; resume() relance ;
//  - détection d'emballement : valeur non finie ou crête pré-limiteur > 64 ⇒ coupure automatique + événement ;
//  - tous les gains (source on/off, effet on/off, master) sont rampés : pas de clic ;
//  - chaque Feedback Lab possède son propre garde de boucle (voir feedback.js).
import { clamp, dbToLin, rng, toNorm, fromNorm, DCBlock, coerce } from './core.js';
import { EFFECTS, SOURCES, MACROS, MACRO_FALLBACK, FAMILIES, effectsOfFamily } from './registry.js';
import { ModMatrix, modulated, MODULATORS } from './mod.js';
import { Limiter } from './limiter.js';

const BLK = 128;
const mkBuf = () => new Float32Array(BLK);

/** Source externe : échantillon importé (lecture en boucle) ou entrée live (micro). */
class External {
  constructor(kind, sr) { this.kind = kind; this.sr = sr; this.buf = null; this.pos = 0; this.loop = true; this.done = false; this.level = -12; this.p = { level: -12 }; }
  set(id, v) { if (id === 'level') this.level = this.p.level = clamp(+v || 0, -48, 12); }
  setSample(L, R, loop = true) { this.buf = { L, R: R || L }; this.pos = 0; this.loop = loop; this.done = false; }
  process(inL, inR, oL, oR, n) {
    const g = dbToLin(this.level);
    if (this.kind === 'mic') { for (let i = 0; i < n; i++) { oL[i] = (inL ? inL[i] : 0) * g; oR[i] = (inR ? inR[i] : inL ? inL[i] : 0) * g; } return; }
    const b = this.buf; if (!b || !b.L.length) { oL.fill(0, 0, n); oR.fill(0, 0, n); return; }
    const N = b.L.length; for (let i = 0; i < n; i++) { if (this.done) { oL[i] = oR[i] = 0; continue; } oL[i] = b.L[this.pos] * g; oR[i] = b.R[this.pos] * g; if (++this.pos >= N) { if (this.loop) this.pos = 0; else this.done = true; } }
  }
  reset() { this.pos = 0; this.done = false; }
}
export const EXTERNAL_DEFS = {
  sample: { id: 'sample', label: 'Fichier importé', group: 'externe', params: [{ id: 'level', label: 'Niveau', min: -48, max: 12, def: -12, curve: 'lin', unit: 'dB' }] },
  mic: { id: 'mic', label: 'Micro / entrée', group: 'externe', params: [{ id: 'level', label: 'Niveau', min: -48, max: 12, def: -12, curve: 'lin', unit: 'dB' }] },
};

export class Engine {
  constructor(sr = 48000, seed = 1) {
    this.sr = sr; this.seed = seed; this.bpm = 120;
    this.sources = []; this.chain = []; this.mod = new ModMatrix(sr); this.nextId = 1;
    this.macros = MACROS.map((m) => ({ id: m.id, value: 0, targets: [] }));
    this.fallback = {}; this.master = { level: 0, ceiling: -1 };
    this.limiter = new Limiter(sr, -1, 120, 2); this.dc = [new DCBlock(sr, 8), new DCBlock(sr, 8)];
    this.mg = 1; this.pg = 1; this.pt = 1; this.panicked = false; this.kPanic = 1 - Math.exp(-1 / (0.0015 * sr)); this.kResume = 1 - Math.exp(-1 / (0.012 * sr));
    this.events = []; this.modded = new Map(); this.offs = new Map(); this.level = 0; this.pre = { peak: 0, rms: 0 };
    this.sL = mkBuf(); this.sR = mkBuf(); this.mL = mkBuf(); this.mR = mkBuf(); this.iL = mkBuf(); this.iR = mkBuf(); this.tL = mkBuf(); this.tR = mkBuf(); this.fL = mkBuf(); this.fR = mkBuf(); this.zero = mkBuf();
    this.samples = new Map(); this.byp = 0; this.bypT = 0; this.dL = mkBuf(); this.dR = mkBuf();
  }
  // ---------- construction ----------
  id(prefix) { return prefix + (this.nextId++); }
  addSource(type, opts = {}) {
    const ext = EXTERNAL_DEFS[type]; const def = SOURCES[type] || ext; if (!def) throw new Error('source inconnue : ' + type);
    const node = ext ? new External(type, this.sr) : def.create(this.sr, (opts.seed ?? this.seed) + this.sources.length * 31);
    const s = { id: opts.id || this.id('src'), type, def, node, on: opts.on !== false, g: 0, base: {} };
    this.sources.push(s); for (const p of def.params) s.base[p.id] = p.def;
    for (const [k, v] of Object.entries(opts.params || {})) this.setParam(s.id, k, v);
    s.g = s.on ? 1 : 0; if (node.snap) node.snap(); return s.id;
  }
  removeSource(id) { this.sources = this.sources.filter((s) => s.id !== id); this.mod.routes = this.mod.routes.filter((r) => r.slot !== id); }
  addFx(type, opts = {}) {
    const def = EFFECTS[type]; if (!def) throw new Error('effet inconnu : ' + type);
    const node = def.create(this.sr, (opts.seed ?? this.seed) + this.chain.length * 53 + 7);
    const f = { id: opts.id || this.id('fx'), type, def, node, on: opts.on !== false, act: opts.on === false ? 0 : 1, mix: opts.mix ?? 1, inDb: opts.inDb ?? 0, outDb: opts.outDb ?? 0, par: !!opts.par, base: {} };
    for (const p of def.params) f.base[p.id] = p.def;
    if (opts.at === undefined || opts.at >= this.chain.length) this.chain.push(f); else this.chain.splice(Math.max(0, opts.at), 0, f);
    for (const [k, v] of Object.entries(opts.params || {})) this.setParam(f.id, k, v);
    node.snap?.(); return f.id;
  }
  removeFx(id) { this.chain = this.chain.filter((f) => f.id !== id); this.mod.routes = this.mod.routes.filter((r) => r.slot !== id); }
  moveFx(id, to) { const i = this.chain.findIndex((f) => f.id === id); if (i < 0) return; const [f] = this.chain.splice(i, 1); this.chain.splice(clamp(to, 0, this.chain.length), 0, f); }
  slot(id) { return this.chain.find((f) => f.id === id) || this.sources.find((s) => s.id === id); }
  setParam(id, param, v) { const s = this.slot(id); if (!s) return false; const d = s.def.params.find((p) => p.id === param); if (!d) return false; v = coerce(d, v); s.base[param] = v; if (!this.modded.has(id + ':' + param)) s.node.set(param, v); return true; }
  setFx(id, patch) { const f = this.chain.find((x) => x.id === id); if (!f) return; for (const k of ['on', 'mix', 'inDb', 'outDb', 'par']) if (k in patch) f[k] = k === 'mix' ? clamp(patch[k], 0, 1) : k === 'inDb' || k === 'outDb' ? clamp(patch[k], -48, 24) : patch[k]; }
  setSource(id, patch) { const s = this.sources.find((x) => x.id === id); if (!s) return; if ('on' in patch) s.on = !!patch.on; }
  setSample(id, L, R, loop = true) { const s = this.sources.find((x) => x.id === id); if (s?.node.setSample) s.node.setSample(L, R, loop); }
  setMacro(id, v) { const m = this.macros.find((x) => x.id === id); if (m) m.value = clamp(v, 0, 1); }
  addMacroTarget(id, slot, param, amount) { const m = this.macros.find((x) => x.id === id); if (m) { const t = m.targets.find((x) => x.slot === slot && x.param === param); if (t) t.amount = amount; else m.targets.push({ slot, param, amount }); } }
  setMaster(patch) { if ('level' in patch) this.master.level = clamp(patch.level, -48, 12); if ('ceiling' in patch) { this.master.ceiling = clamp(patch.ceiling, -24, 0); this.limiter.setCeiling(this.master.ceiling); } }
  /** Compare : contourne toute la chaîne (et les macros de repli) avec un fondu — écoute du signal d'origine (sources seules). */
  setBypass(on) { this.bypT = on ? 1 : 0; }
  setBpm(b) { this.bpm = clamp(b, 20, 300); }

  // ---------- arrêt d'urgence ----------
  panic(reason = 'manuel') { if (this.panicked) return; this.panicked = true; this.pt = 0; this.events.push({ type: 'panic', reason }); }
  resume() { if (!this.panicked) return; this.panicked = false; this.pt = 1; }
  /** Remise à zéro complète sans toucher aux réglages. */
  resetAll() { for (const s of this.sources) s.node.reset?.(); for (const f of this.chain) f.node.reset?.(); for (const k of Object.values(this.fallback)) k.reset?.(); this.mod.reset(); this.limiter.reset(); for (const d of this.dc) d.reset(); this.level = 0; }

  // ---------- modulation ----------
  applyMods(n) {
    const offs = this.offs; this.mod.offsets(n, { bpm: this.bpm, level: this.level }, offs);
    for (const m of this.macros) { if (m.value <= 0) continue; for (const t of m.targets) { const k = t.slot + ':' + t.param; offs.set(k, (offs.get(k) || 0) + m.value * t.amount); } }
    // macros automatiques : par nom de paramètre
    const hit = new Array(this.macros.length).fill(0);
    for (const f of this.chain) {
      if (!f.on && f.act < 0.01) continue;
      for (let mi = 0; mi < MACROS.length; mi++) { const val = this.macros[mi].value; const w = MACROS[mi].w; for (const p of f.def.params) { const wt = w[p.id]; if (wt === undefined || p.curve === 'choice' || p.curve === 'bool') continue; hit[mi]++; if (val > 0) { const k = f.id + ':' + p.id; offs.set(k, (offs.get(k) || 0) + val * wt); } } }
    }
    this.macroHit = hit;
    const seen = new Set();
    for (const [k, off] of offs) {
      const [id, param] = k.split(':'); const s = this.slot(id); if (!s) continue; const d = s.def.params.find((p) => p.id === param); if (!d || d.curve === 'choice' || d.curve === 'bool') continue;
      seen.add(k); s.node.set(param, modulated(d, s.base[param], clamp(off, -1, 1))); this.modded.set(k, true);
    }
    for (const k of [...this.modded.keys()]) if (!seen.has(k)) { const [id, param] = k.split(':'); const s = this.slot(id); if (s) s.node.set(param, s.base[param]); this.modded.delete(k); }
  }
  fallbackNode(mid) {
    if (this.fallback[mid]) return this.fallback[mid];
    const spec = MACRO_FALLBACK[mid]; const node = EFFECTS[spec.fx].create(this.sr, this.seed + 900 + mid.length); for (const [k, v] of Object.entries(spec.set)) node.set(k, v); node.snap?.(); return (this.fallback[mid] = node);
  }

  // ---------- traitement ----------
  /** Écrit n échantillons stéréo dans outL/outR. inL/inR : entrée live (micro) facultative. */
  process(outL, outR, n, inL = null, inR = null) {
    for (let o = 0; o < n; o += BLK) this.block(outL, outR, o, Math.min(BLK, n - o), inL, inR);
  }
  block(outL, outR, o, m, inL, inR) {
    const { sL, sR, mL, mR, tL, tR, iL, iR, fL, fR } = this;
    if (this.panicked && this.pg < 0.001) { // arrêt achevé : tout remettre à zéro, rester muet
      if (!this.wasReset) { this.resetAll(); this.wasReset = true; }
      this.pg = 0; for (let i = 0; i < m; i++) outL[o + i] = outR[o + i] = 0; return;
    }
    this.wasReset = false;
    this.applyMods(m);
    // sources
    mL.fill(0, 0, m); mR.fill(0, 0, m);
    for (const s of this.sources) {
      const tgt = s.on ? 1 : 0; if (s.g === 0 && tgt === 0) continue;
      const inBlockL = inL ? inL.subarray(o, o + m) : null, inBlockR = inR ? inR.subarray(o, o + m) : null;
      s.node.process(inBlockL || this.zero, inBlockR || this.zero, sL, sR, m);
      const g0 = s.g, g1 = g0 + (tgt - g0) * 0.5; s.g = Math.abs(tgt - g1) < 1e-3 ? tgt : g1;
      for (let i = 0; i < m; i++) { const g = g0 + (s.g - g0) * (i / m); mL[i] += sL[i] * g; mR[i] += sR[i] * g; }
    }
    // chaîne
    this.dL.set(mL.subarray(0, m)); this.dR.set(mR.subarray(0, m)); // signal d'origine (pour la comparaison)
    iL.set(mL.subarray(0, m)); iR.set(mR.subarray(0, m)); // entrée du dernier étage série
    for (const f of this.chain) {
      const tgt = f.on ? 1 : 0; if (f.act === 0 && tgt === 0) continue;
      const a0 = f.act; f.act = Math.abs(tgt - a0) < 1e-3 ? tgt : a0 + (tgt - a0) * 0.3; const a1 = f.act;
      const gi = dbToLin(f.inDb), go = dbToLin(f.outDb);
      const srcL = f.par ? iL : mL, srcR = f.par ? iR : mR;
      for (let i = 0; i < m; i++) { tL[i] = srcL[i] * gi; tR[i] = srcR[i] * gi; }
      f.node.process(tL, tR, tL, tR, m);
      if (f.par) { for (let i = 0; i < m; i++) { const w = f.mix * (a0 + (a1 - a0) * (i / m)) * go; mL[i] += tL[i] * w; mR[i] += tR[i] * w; } }
      else {
        iL.set(mL.subarray(0, m)); iR.set(mR.subarray(0, m));
        for (let i = 0; i < m; i++) { const w = f.mix * (a0 + (a1 - a0) * (i / m)); mL[i] = mL[i] * (1 - w) + tL[i] * go * w; mR[i] = mR[i] * (1 - w) + tR[i] * go * w; }
      }
    }
    // macros de repli (aucun paramètre de la chaîne ne répond)
    for (let mi = 0; mi < MACROS.length; mi++) {
      const val = this.macros[mi].value; if (val <= 0.001 || (this.macroHit && this.macroHit[mi] > 0)) continue;
      const spec = MACRO_FALLBACK[MACROS[mi].id], node = this.fallbackNode(MACROS[mi].id), w = clamp(val * (spec.scale || 1), 0, 1);
      node.set('mix', 1); for (let i = 0; i < m; i++) { fL[i] = mL[i]; fR[i] = mR[i]; } node.process(fL, fR, fL, fR, m);
      for (let i = 0; i < m; i++) { mL[i] = mL[i] * (1 - w) + fL[i] * w; mR[i] = mR[i] * (1 - w) + fR[i] * w; }
    }
    if (this.byp !== 0 || this.bypT !== 0) { const b0 = this.byp; this.byp = Math.abs(this.bypT - b0) < 1e-3 ? this.bypT : b0 + (this.bypT - b0) * 0.4; const b1 = this.byp; for (let i = 0; i < m; i++) { const b = b0 + (b1 - b0) * (i / m); mL[i] = mL[i] * (1 - b) + this.dL[i] * b; mR[i] = mR[i] * (1 - b) + this.dR[i] * b; } }
    // master + protection
    const mg1 = dbToLin(this.master.level), mg0 = this.mg; this.mg = mg1; let pk = 0, ss = 0, bad = false;
    const kp = this.pt > this.pg ? this.kResume : this.kPanic;
    for (let i = 0; i < m; i++) {
      const g = mg0 + (mg1 - mg0) * (i / m); this.pg += (this.pt - this.pg) * kp;
      let l = this.dc[0].process(mL[i]) * g * this.pg, r = this.dc[1].process(mR[i]) * g * this.pg;
      if (l !== l || r !== r || l === Infinity || l === -Infinity || r === Infinity || r === -Infinity) { bad = true; l = r = 0; }
      const a = Math.max(Math.abs(l), Math.abs(r)); if (a > pk) pk = a; ss += l * l + r * r; mL[i] = l; mR[i] = r;
    }
    this.level += (Math.sqrt(ss / (2 * m)) - this.level) * 0.3; this.pre.peak = pk; this.pre.rms = Math.sqrt(ss / (2 * m));
    if (bad || pk > 64) { this.panic(bad ? 'valeur non finie' : 'emballement'); this.events.push({ type: 'runaway' }); }
    this.limiter.process(mL, mR, m);
    for (let i = 0; i < m; i++) { outL[o + i] = mL[i]; outR[o + i] = mR[i]; }
  }
  meters() { const l = this.limiter.meters(); return { ...l, prePeak: this.pre.peak, preRms: this.pre.rms, panicked: this.panicked, limiting: l.gr < 0.97 }; }
  viz() { return { meters: this.meters(), mods: this.mod.values(), macros: this.macros.map((m) => m.value), chain: this.chain.map((f) => ({ id: f.id, viz: f.node.viz?.() || null })), sources: this.sources.map((s) => ({ id: s.id, viz: s.node.viz?.() || null })) }; }
  takeEvents() { const e = this.events; this.events = []; return e; }

  // ---------- état / presets ----------
  toJSON() {
    return {
      v: 1, seed: this.seed, bpm: this.bpm, master: { ...this.master },
      sources: this.sources.map((s) => ({ id: s.id, type: s.type, on: s.on, params: { ...s.base } })),
      chain: this.chain.map((f) => ({ id: f.id, type: f.type, on: f.on, mix: f.mix, inDb: f.inDb, outDb: f.outDb, par: f.par, params: { ...f.base } })),
      mods: [...this.mod.sources.values()].map((m) => ({ id: m.id, type: m.def.id, params: { ...m.p } })), routes: this.mod.routes.map((r) => ({ ...r })),
      macros: this.macros.map((m) => ({ id: m.id, value: m.value, targets: m.targets.map((t) => ({ ...t })) })),
    };
  }
  static fromJSON(j, sr = 48000) {
    const e = new Engine(sr, j.seed ?? 1); e.bpm = j.bpm ?? 120; let maxId = 0; const bump = (id) => { const k = parseInt(String(id).replace(/\D/g, ''), 10); if (k > maxId) maxId = k; };
    for (const s of j.sources || []) { e.addSource(s.type, { id: s.id, on: s.on, params: s.params }); bump(s.id); }
    for (const f of j.chain || []) { e.addFx(f.type, { id: f.id, on: f.on, mix: f.mix, inDb: f.inDb, outDb: f.outDb, par: f.par, params: f.params }); bump(f.id); }
    for (const m of j.mods || []) e.mod.addSource(m.id, m.type, m.params);
    for (const r of j.routes || []) e.mod.route(r.src, r.slot, r.param, r.amount);
    for (const m of j.macros || []) { const t = e.macros.find((x) => x.id === m.id); if (t) { t.value = m.value; t.targets = (m.targets || []).map((x) => ({ ...x })); } }
    if (j.master) e.setMaster(j.master); e.nextId = maxId + 1; return e;
  }
  /** Rend `seconds` secondes (+ queue) hors ligne ; renvoie { L, R, sr }. */
  render(seconds, { input = null, tail = 0 } = {}) {
    const n = Math.round((seconds + tail) * this.sr), L = new Float32Array(n), R = new Float32Array(n);
    for (const f of this.chain) f.node.snap?.();
    for (let o = 0; o < n; o += 512) { const m = Math.min(512, n - o); const il = input ? input.L.subarray(o, o + m) : null, ir = input ? input.R.subarray(o, o + m) : null; this.process(L.subarray(o, o + m), R.subarray(o, o + m), m, il, ir); }
    return { L, R, sr: this.sr };
  }
}
export { SOURCES, EFFECTS, MACROS, FAMILIES, effectsOfFamily, MODULATORS };
