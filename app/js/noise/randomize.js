// RANDOMIZE : tirage reproductible (graine) d'un état complet du moteur, à trois intensités (LOW / MEDIUM / EXTREME), avec verrous.
// Jamais de silence ni d'écrêtage : chaque tirage est rendu hors ligne (1,6 s) et vérifié ; le niveau master est calibré sur ≈ −20 dBFS ;
// un tirage raté est rejeté et retiré avec une graine voisine (jusqu'à 10 essais).
// Verrous (Set) : 'src1', 'fx2' (module entier : type + réglages), 'fx2:cutoff' (un réglage), 'mods', 'macros', 'master', 'structure' (garder sources et chaîne).
import { rng, clamp, toNorm, fromNorm } from './core.js';
import { Engine } from './engine.js';
import { SOURCES, EFFECTS } from './registry.js';
import { MODULATORS } from './mod.js';

export const AMOUNTS = {
  low: { nSrc: [1, 2], nFx: [1, 2], jitter: 0.18, intensity: [0.1, 0.4], routes: [0, 1], keepStructure: true },
  medium: { nSrc: [1, 3], nFx: [2, 4], jitter: 0.4, intensity: [0.3, 0.7], routes: [1, 2], keepStructure: false },
  extreme: { nSrc: [2, 4], nFx: [3, 6], jitter: 0.8, intensity: [0.6, 1], routes: [2, 4], keepStructure: false },
};
const ri = (r, [a, b]) => a + Math.floor(r() * (b - a + 1));
const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
const SKIP_FX = new Set(['freeze']); // le gel pur est un outil, pas un tirage
const SAFE_BOOL = new Set(['hold', 'freeze']);

function jitterParams(r, def, base, jitter, skip = new Set(), locks, slotId) {
  const out = { ...base };
  for (const p of def.params) {
    if (skip.has(p.id) || locks?.has(slotId + ':' + p.id) || p.id === 'level' && def.group) continue;
    if (p.curve === 'choice') { if (r() < jitter) out[p.id] = Math.floor(r() * (p.max + 1)); continue; }
    if (p.curve === 'bool') { out[p.id] = SAFE_BOOL.has(p.id) ? (r() < 0.12 * jitter ? 1 : 0) : (r() < 0.5 ? 1 : 0); continue; }
    if (p.id === 'mix') { out[p.id] = clamp(toNorm(p, base[p.id] ?? p.def) + (r() * 2 - 1) * jitter * 0.6, 0.25, 1); continue; }
    if (p.id === 'level' || p.id === 'ceiling' || p.id === 'output' || p.id === 'input') continue;
    const t = clamp(toNorm(p, base[p.id] ?? p.def) + (r() * 2 - 1) * jitter, 0, 1); out[p.id] = fromNorm(p, t);
  }
  return out;
}

/** Tire un état à partir de l'état précédent (prev : JSON du moteur ou null). Retourne un nouveau JSON. */
export function randomState(prev, { amount = 'medium', seed = 1, locks = new Set() } = {}) {
  const A = AMOUNTS[amount] || AMOUNTS.medium, r = rng(seed * 2654435761 >>> 0 || 1); for (let i = 0; i < 5; i++) r();
  const st = prev ? JSON.parse(JSON.stringify(prev)) : { v: 1, seed, bpm: 120, master: { level: 0, ceiling: -1 }, sources: [], chain: [], mods: [], routes: [], macros: [] };
  st.seed = seed; const keepStruct = locks.has('structure') || (A.keepStructure && st.sources.length && st.chain.length);
  let n = 1; const newId = (p) => p + (st.sources.length + st.chain.length + n++ + 100);
  // sources
  if (!keepStruct) {
    const kept = st.sources.filter((s) => locks.has(s.id)); const want = Math.max(kept.length, ri(r, A.nSrc)); const ids = Object.keys(SOURCES); st.sources = kept;
    while (st.sources.length < want) { const type = pick(r, ids); const def = SOURCES[type]; const base = Object.fromEntries(def.params.map((p) => [p.id, p.def])); st.sources.push({ id: newId('src'), type, on: true, params: jitterParams(r, def, base, A.jitter, new Set(['level'])) }); }
    // niveaux répartis : plus il y a de sources, plus chacune est discrète
    for (const s of st.sources) if (!locks.has(s.id)) s.params.level = clamp(-15 - 3 * (st.sources.length - 1) + (r() * 2 - 1) * 2, -34, -10);
  } else for (const s of st.sources) if (!locks.has(s.id)) s.params = jitterParams(r, SOURCES[s.type], s.params, A.jitter, new Set(['level']), locks, s.id);
  // chaîne
  if (!keepStruct) {
    const kept = st.chain.filter((f) => locks.has(f.id)); const want = Math.max(kept.length, ri(r, A.nFx)); const ids = Object.keys(EFFECTS).filter((k) => !SKIP_FX.has(k)); const chain = [];
    const pool = []; for (const f of kept) pool.push(f);
    while (pool.length < want) {
      const type = pick(r, ids); const def = EFFECTS[type]; const t = A.intensity[0] + r() * (A.intensity[1] - A.intensity[0]);
      const base = { ...Object.fromEntries(def.params.map((p) => [p.id, p.def])), ...(def.intensity ? def.intensity(t) : {}) };
      pool.push({ id: newId('fx'), type, on: true, mix: 1, inDb: 0, outDb: 0, par: pool.length > 0 && r() < 0.12 * A.jitter, params: jitterParams(r, def, base, A.jitter * 0.5) });
    }
    // ordre : les modules verrouillés gardent leur rang relatif, les autres sont mélangés
    const free = pool.filter((f) => !locks.has(f.id)); for (let i = free.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [free[i], free[j]] = [free[j], free[i]]; }
    let fi = 0; for (const f of pool) chain.push(locks.has(f.id) ? f : free[fi++]);
    st.chain = chain;
  } else for (const f of st.chain) if (!locks.has(f.id)) f.params = jitterParams(r, EFFECTS[f.type], f.params, A.jitter, new Set(), locks, f.id);
  // modulation
  if (!locks.has('mods')) {
    st.mods = []; st.routes = []; const nr = ri(r, A.routes); const mt = Object.keys(MODULATORS).filter((k) => k !== 'envmod');
    for (let i = 0; i < nr && st.chain.length; i++) {
      const mid = 'mod' + (i + 1); const type = pick(r, mt); const def = MODULATORS[type]; const params = {};
      for (const p of def.params) if (['rate', 'smooth', 'chaos', 'glide', 'slew'].includes(p.id)) params[p.id] = fromNorm(p, 0.15 + r() * 0.6);
      st.mods.push({ id: mid, type, params });
      const f = pick(r, st.chain), cands = EFFECTS[f.type].params.filter((p) => p.curve === 'lin' || p.curve === 'exp').filter((p) => p.id !== 'mix' && p.id !== 'level' && p.id !== 'ceiling');
      if (cands.length) st.routes.push({ src: mid, slot: f.id, param: pick(r, cands).id, amount: (r() < 0.5 ? -1 : 1) * (0.15 + r() * 0.3 * (A.jitter + 0.4)) });
    }
  }
  if (!locks.has('macros')) st.macros = ['grain', 'dirt', 'chaos', 'pressure', 'decay', 'density', 'instability', 'depth'].map((id) => ({ id, value: 0, targets: [] }));
  return st;
}

/** Calibre le master sur ≈ −20 dBFS (rendu hors ligne) et vérifie : non silencieux, sans coupure de sécurité, sans emballement. */
export function checkState(st, sr = 48000, seconds = 1.6, samples = null) {
  const s = JSON.parse(JSON.stringify(st)); s.master = { ...(s.master || {}), level: 0, ceiling: 0 };
  const e = Engine.fromJSON(s, sr); if (samples) for (const src of e.sources) { const m = src.type === 'sample' && samples.get(src.id); if (m) e.setSample(src.id, m.L, m.R || m.L, true); } const o = e.render(seconds); const m = e.meters();
  let ss = 0, n = 0, pk = 0; for (let i = Math.round(sr * 0.4); i < o.L.length; i++) { ss += o.L[i] * o.L[i] + o.R[i] * o.R[i]; n += 2; pk = Math.max(pk, Math.abs(o.L[i]), Math.abs(o.R[i])); }
  const rmsv = Math.sqrt(ss / Math.max(1, n)); const ok = rmsv > 2e-4 && Number.isFinite(rmsv) && !m.panicked;
  return { ok, rms: rmsv, db: 20 * Math.log10(rmsv + 1e-12), peak: pk, level: ok ? clamp(-20 - 20 * Math.log10(rmsv), -24, 18) : 0 };
}

/** Tirage vérifié : renvoie { state, check, attempts }. Le master est recalibré sauf si 'master' est verrouillé. */
export function randomize(prev, opts = {}) {
  const base = opts.seed ?? 1; const locks = opts.locks || new Set(); let last = null;
  for (let i = 0; i < 10; i++) {
    const st = randomState(prev, { ...opts, seed: base + i, locks }); const c = checkState(st, opts.sr || 48000);
    if (c.ok) { if (!locks.has('master')) st.master = { ...(st.master || {}), level: Math.round(c.level * 10) / 10, ceiling: st.master?.ceiling ?? -1 }; return { state: st, check: c, attempts: i + 1 }; }
    last = { state: st, check: c, attempts: i + 1 };
  }
  last.state.master = { level: 0, ceiling: -1 }; return { ...last, failed: true };
}
