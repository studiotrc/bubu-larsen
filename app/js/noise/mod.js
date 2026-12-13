// CHAOS MODULATOR — générateurs de modulation (LFO, aléatoire lissé, échantillonneur-bloqueur, enveloppe, séquenceur à pas, chaos)
// et matrice de modulation : une source peut piloter plusieurs paramètres. Les déplacements sont exprimés en unités normalisées
// (0…1 de la plage du paramètre) : un même « amount » a donc un sens musical identique pour tous les paramètres.
// Modes de cadence : libre (Hz), synchronisé au tempo (divisions), chaotique (la vitesse elle-même dérive de façon aléatoire).
import { P, PCHOICE, TAU, clamp, lerp, rng, gauss, toNorm, fromNorm } from './core.js';
import { Params } from './core.js';

const DIVS = ['1/1', '1/2', '1/4', '1/8', '1/16', '1/32', '1/4 pointée', '1/8 triolet'];
const BEATS = [4, 2, 1, 0.5, 0.25, 0.125, 1.5, 1 / 3];
const COMMON = () => [
  PCHOICE('mode', 'Cadence', ['Libre', 'Synchro tempo', 'Chaotique'], 0),
  P('rate', 'Vitesse libre', 0.03, 25, 1.2, { curve: 'exp', unit: 'Hz' }),
  PCHOICE('div', 'Division (synchro)', DIVS, 2),
  P('chaos', 'Dérive de vitesse (chaotique)', 0, 1, 0.6),
  P('depth', 'Profondeur', 0, 1, 1),
];
const smoothstep = (t) => t * t * (3 - 2 * t);

class Modulator {
  constructor(def, sr, seed) {
    this.def = def; this.sr = sr; this.r = rng(seed ^ 0x9e3779b9); this.params = new Params(def.params); this.p = this.params.p;
    this.ph = 0; this.cur = 0; this.prev = 0; this.next = 0; this.out = 0; this.walk = 0; this.walkT = 0; this.k = 0; this.lg = 0.37; this.env = 0; this.sh = 0; this.slewed = 0;
    this.next = this.pick(); this.prev = this.pick();
  }
  set(id, v) { this.params.set(id, v); }
  get kind() { return this.def.id; }
  pick() { return this.r() * 2 - 1; }
  freq(bpm) {
    const p = this.p, mode = p.mode | 0;
    if (mode === 1) return (bpm / 60) / BEATS[p.div | 0];
    if (mode === 2) return p.rate * 2 ** (this.walk * 2.2 * p.chaos);
    return p.rate;
  }
  reset() { this.ph = 0; this.walk = this.walkT = 0; this.env = 0; this.k = 0; this.out = 0; }
  /** Avance de n échantillons ; renvoie la valeur de modulation (−1…1, ou 0…1 pour l'enveloppe) multipliée par la profondeur. */
  tick(n, ctx = {}) {
    const p = this.p, sr = this.sr, id = this.def.id;
    if ((p.mode | 0) === 2) { const u = n / 32; this.walkT = clamp(this.walkT * 0.996 ** u + gauss(this.r) * 0.1 * Math.sqrt(u), -1.5, 1.5); this.walk += (this.walkT - this.walk) * Math.min(1, n / sr * 6); }
    if (id === 'envmod') {
      const x = ctx.level || 0, ka = 1 - Math.exp(-n / (Math.max(0.0005, p.attack) * sr)), kr = 1 - Math.exp(-n / (Math.max(0.005, p.release) * sr));
      this.env += (x * p.gain - this.env) * (x > this.env ? ka : kr); this.out = clamp(this.env, 0, 1) * p.depth; return this.out;
    }
    const f = this.freq(ctx.bpm || 120); this.ph += f * n / sr; let wrapped = false; while (this.ph >= 1) { this.ph -= 1; wrapped = true; this.k = (this.k + 1) | 0; }
    let v = 0; const ph = this.ph;
    if (id === 'lfo') {
      const sh = p.shape | 0, x = (ph + p.phase) % 1;
      v = sh === 0 ? Math.sin(TAU * x) : sh === 1 ? 1 - 4 * Math.abs(x - 0.5) : sh === 2 ? 2 * x - 1 : sh === 3 ? (x < 0.5 ? 1 : -1) : 1 - 2 * x;
      if (sh === 3 && p.smooth > 0) { const w = p.smooth * 0.25; const e = x < 0.5 ? Math.min(1, x / Math.max(w, 1e-4)) : Math.min(1, (x - 0.5) / Math.max(w, 1e-4)); v = x < 0.5 ? lerp(-1, 1, smoothstep(e)) : lerp(1, -1, smoothstep(e)); }
    } else if (id === 'randmod') {
      if (wrapped) { this.prev = this.next; this.next = this.pick(); }
      const t = ph; v = lerp(this.prev, this.next, lerp(t, smoothstep(t), p.smooth));
    } else if (id === 'samplehold') {
      if (wrapped) this.sh = this.pick();
      const kk = 1 - Math.exp(-n / (Math.max(0.0005, p.slew * 0.4) * sr)); this.slewed += (this.sh - this.slewed) * (p.slew <= 0.001 ? 1 : kk); v = this.slewed;
    } else if (id === 'steps') {
      const cnt = p.length | 0; if (wrapped) { this.prev = this.cur; }
      const idx = this.k % cnt; this.cur = p['s' + (idx + 1)];
      const prevIdx = (idx + cnt - 1) % cnt; v = lerp(p['s' + (prevIdx + 1)], this.cur, p.glide <= 0.001 ? 1 : smoothstep(clamp(ph / Math.max(0.02, p.glide), 0, 1)));
    } else if (id === 'chaosmod') {
      if (wrapped) { this.prev = this.next; this.lg = p.r * this.lg * (1 - this.lg); if (this.lg < 1e-3 || this.lg > 0.999 || this.lg !== this.lg) this.lg = 0.2 + this.r() * 0.6; this.next = this.lg * 2 - 1; }
      v = lerp(this.prev, this.next, lerp(ph, smoothstep(ph), p.smooth));
    }
    this.out = v * p.depth; return this.out;
  }
  state() { return { out: this.out, ph: this.ph, k: this.k }; }
}
const mk = (id, label, extra) => { const def = { id, label, params: extra }; def.create = (sr = 48000, seed = 1) => new Modulator(def, sr, seed); return def; };
const STEP_P = Array.from({ length: 8 }, (_, i) => P('s' + (i + 1), 'Pas ' + (i + 1), -1, 1, [0.8, -0.2, 0.4, -0.9, 0.1, 0.6, -0.5, 0.3][i]));
export const MODULATORS = {
  lfo: mk('lfo', 'LFO', [...COMMON(), PCHOICE('shape', 'Forme', ['Sinus', 'Triangle', 'Dent de scie', 'Carré', 'Dent inversée'], 0), P('phase', 'Phase', 0, 0.5, 0), P('smooth', 'Arrondi du carré', 0, 1, 0.2)]),
  randmod: mk('randmod', 'Aléatoire lissé', [...COMMON(), P('smooth', 'Lissage', 0, 1, 0.6)]),
  samplehold: mk('samplehold', 'Échantillonneur-bloqueur', [...COMMON(), P('slew', 'Glissement', 0, 1, 0)]),
  steps: mk('steps', 'Séquenceur à pas', [...COMMON(), P('length', 'Nombre de pas', 2, 8, 8, { curve: 'int' }), P('glide', 'Glissando', 0, 1, 0.1), ...STEP_P]),
  chaosmod: mk('chaosmod', 'Chaos (logistique)', [...COMMON(), P('r', 'Paramètre r', 3.5, 3.99, 3.9), P('smooth', 'Lissage', 0, 1, 0.5)]),
  envmod: mk('envmod', 'Suiveur d’enveloppe', [P('attack', 'Attaque', 0.0005, 0.5, 0.01, { curve: 'exp', unit: 's' }), P('release', 'Relâchement', 0.01, 2, 0.25, { curve: 'exp', unit: 's' }), P('gain', 'Sensibilité', 0.5, 12, 4, { curve: 'exp' }), P('depth', 'Profondeur', 0, 1, 1)]),
};

/**
 * Matrice : sources (id → Modulator) et routes { src, slot, param, amount ∈ [−1, 1] }.
 * offsets() calcule, pour chaque cible (« slot:param »), la somme des (valeur × amount) en unités normalisées.
 */
export class ModMatrix {
  constructor(sr = 48000) { this.sr = sr; this.sources = new Map(); this.routes = []; this.seedBase = 1; }
  addSource(id, type, params = {}, seed) { const def = MODULATORS[type]; if (!def) throw new Error('source de modulation inconnue : ' + type); const m = def.create(this.sr, seed ?? (this.seedBase + this.sources.size * 17)); for (const [k, v] of Object.entries(params)) m.set(k, v); m.id = id; this.sources.set(id, m); return m; }
  removeSource(id) { this.sources.delete(id); this.routes = this.routes.filter((r) => r.src !== id); }
  route(src, slot, param, amount) { const r = this.routes.find((x) => x.src === src && x.slot === slot && x.param === param); if (r) r.amount = amount; else this.routes.push({ src, slot, param, amount }); }
  unroute(src, slot, param) { this.routes = this.routes.filter((r) => !(r.src === src && r.slot === slot && r.param === param)); }
  reset() { for (const m of this.sources.values()) m.reset(); }
  offsets(n, ctx, out = new Map()) {
    out.clear(); const vals = new Map();
    for (const [id, m] of this.sources) vals.set(id, m.tick(n, ctx));
    for (const r of this.routes) { const v = vals.get(r.src); if (v === undefined) continue; const key = r.slot + ':' + r.param; out.set(key, (out.get(key) || 0) + v * r.amount); }
    return out;
  }
  values() { const o = {}; for (const [id, m] of this.sources) o[id] = m.out; return o; }
}
/** Valeur de paramètre = base décalée de offset (unités normalisées), bornée à la plage. */
export function modulated(def, base, offset) { return fromNorm(def, clamp(toNorm(def, base) + offset, 0, 1)); }
