// RANDOM PEDALBOARD : tire une CHAÎNE d'effets (sources conservées) dans un ordre de pédalier cohérent, selon un style.
// Reproductible (graine), verrouillable (modules gardés), vérifiée hors ligne : jamais silencieuse, jamais emballée, master calibré.
import { rng, clamp } from './core.js';
import { EFFECTS } from './registry.js';
import { checkState } from './randomize.js';
import { toNorm, fromNorm } from './core.js';

export const PEDAL_STYLES = {
  destroy: { label: 'DESTROY', fam: { fuzz: 5, degrade: 4, filter: 2, spectral: 2, resonance: 1, time: 1 } },
  drone: { label: 'DRONE', fam: { filter: 3, resonance: 3, time: 5, feedback: 2, grain: 2, fuzz: 1 } },
  industrial: { label: 'INDUSTRIAL', fam: { fuzz: 3, degrade: 3, spectral: 3, resonance: 3, time: 2, filter: 2 } },
  glitch: { label: 'GLITCH', fam: { grain: 4, degrade: 4, time: 3, spectral: 2, filter: 1, fuzz: 1 } },
};
// Rang de pédalier : gain/fuzz → dégradation → filtres/résonances → spectral/modulation → grain → feedback → temps/espace
const RANK = { fuzz: 0, degrade: 1, filter: 2, resonance: 3, spectral: 4, modulation: 4, grain: 5, feedback: 6, time: 7 };
const SKIP = new Set(['freeze', 'infinitedrone']);

export const pedalRank = (type) => RANK[EFFECTS[type]?.family] ?? 5;

function drawFx(r, type, intensity) {
  const def = EFFECTS[type]; const base = Object.fromEntries(def.params.map((p) => [p.id, p.def]));
  const set = def.intensity ? def.intensity(intensity) : {};
  const params = { ...base, ...set };
  for (const p of def.params) { // petite variation pour que deux tirages ne soient jamais identiques
    if (p.curve === 'choice') { if (r() < 0.5) params[p.id] = Math.floor(r() * (p.max + 1)); continue; }
    if (p.curve === 'bool' || ['mix', 'level', 'ceiling', 'input', 'output'].includes(p.id)) continue;
    params[p.id] = fromNorm(p, clamp(toNorm(p, params[p.id]) + (r() * 2 - 1) * 0.18, 0, 1));
  }
  return params;
}

/**
 * prev : JSON du moteur (sources conservées). Renvoie { state, check, attempts, order } ; `locks` : ids de modules à garder tels quels.
 */
export function randomPedalboard(prev, { style = 'destroy', size = 4, seed = 1, intensity = 0.6, locks = new Set(), sr = 48000, samples = null } = {}) {
  const S = PEDAL_STYLES[style] || PEDAL_STYLES.destroy;
  let last = null;
  for (let attempt = 0; attempt < 10; attempt++) {
    const r = rng(((seed + attempt) * 2246822519) >>> 0 || 1); for (let i = 0; i < 4; i++) r();
    const st = JSON.parse(JSON.stringify(prev));
    const kept = st.chain.filter((f) => locks.has(f.id));
    const pool = []; const used = new Map();
    for (const f of kept) used.set(f.type, (used.get(f.type) || 0) + 1);
    const types = Object.keys(EFFECTS).filter((t) => !SKIP.has(t) && S.fam[EFFECTS[t].family]);
    const weight = (t) => S.fam[EFFECTS[t].family] / (1 + (used.get(t) || 0) * 3) / (1 + 0.6 * [...used.keys()].filter((u) => EFFECTS[u].family === EFFECTS[t].family).length);
    const want = Math.max(kept.length, clamp(Math.round(size), 1, 8));
    let id = 1; const ids = new Set(st.chain.map((f) => f.id)); const nid = () => { while (ids.has('pb' + id)) id++; ids.add('pb' + id); return 'pb' + id; };
    while (kept.length + pool.length < want) {
      const tot = types.reduce((s, t) => s + weight(t), 0); let x = r() * tot, pick = types[0];
      for (const t of types) { x -= weight(t); if (x <= 0) { pick = t; break; } }
      used.set(pick, (used.get(pick) || 0) + 1);
      pool.push({ id: nid(), type: pick, on: true, mix: 1, inDb: 0, outDb: 0, par: false, params: drawFx(r, pick, clamp(intensity + (r() - 0.5) * 0.3, 0.05, 1)) });
    }
    // ordre de pédalier : les modules verrouillés gardent leur place relative, les nouveaux s'insèrent selon leur rang
    const chain = [...kept];
    for (const f of pool.sort((a, b) => pedalRank(a.type) - pedalRank(b.type))) {
      let at = chain.length; for (let i = 0; i < chain.length; i++) if (!locks.has(chain[i].id) || pedalRank(chain[i].type) > pedalRank(f.type)) { if (pedalRank(chain[i].type) > pedalRank(f.type)) { at = i; break; } }
      chain.splice(at, 0, f);
    }
    st.chain = chain; st.seed = seed;
    const check = checkState(st, sr, 1.6, samples);
    last = { state: st, check, attempts: attempt + 1, order: chain.map((f) => f.type) };
    if (check.ok) { st.master = { ...(st.master || {}), level: Math.round(check.level * 10) / 10, ceiling: st.master?.ceiling ?? -1 }; return last; }
  }
  last.failed = true; return last;
}
