// MUTATION MATRIX — applique à un son existant (riff, enregistrement, texture) une famille de transformations à une intensité donnée,
// rend le résultat hors ligne, le normalise et renvoie un nœud de lignée (qui peut à son tour servir de source : arbre de mutations).
// Familles : FUZZ, GRAIN, FEEDBACK, SPECTRAL, DEGRADATION, MODULATION, RESONANCE × intensités LOW / MED / HIGH / EXTREME.
import { rng, clamp } from './core.js';
import { Engine } from './engine.js';
import { EFFECTS, effectsOfFamily } from './registry.js';

export const MUTATION_FAMILIES = {
  FUZZ: { label: 'FUZZ', fx: () => effectsOfFamily('fuzz').map((d) => d.id).concat(['fuzzarch']).filter((v, i, a) => a.indexOf(v) === i) },
  GRAIN: { label: 'GRAIN', fx: () => ['granulardestroyer', 'granulardelay', 'glitch'] },
  FEEDBACK: { label: 'FEEDBACK', fx: () => ['feedbacklab', 'delay', 'comb'] },
  SPECTRAL: { label: 'SPECTRAL', fx: () => ['spectral', 'freqshift', 'formant'] },
  DEGRADATION: { label: 'DÉGRADATION', fx: () => effectsOfFamily('degrade').map((d) => d.id) },
  MODULATION: { label: 'MODULATION', fx: () => ['stereomod', 'wowflutter', 'unstabledelay', 'ringmod', 'freqshift'] },
  RESONANCE: { label: 'RÉSONANCE', fx: () => ['resonant', 'comb', 'formant', 'metalreverb'] },
};
export const MUTATION_LEVELS = { LOW: 0.2, MED: 0.45, HIGH: 0.72, EXTREME: 1 };
const COUNT = { LOW: 1, MED: 1, HIGH: 2, EXTREME: 3 };
const TAIL = { FEEDBACK: 3, RESONANCE: 2.5, GRAIN: 1.2, MODULATION: 1.2, SPECTRAL: 0.6, FUZZ: 0.3, DEGRADATION: 0.3 };

/** Plan de mutation reproductible (liste d'effets + réglages), sans rendu. */
export function planMutation({ family, level = 'MED', seed = 1 }) {
  const fam = MUTATION_FAMILIES[family]; if (!fam) throw new Error('famille inconnue : ' + family);
  const t = MUTATION_LEVELS[level] ?? 0.45, r = rng(seed * 7919 + 13); for (let i = 0; i < 4; i++) r();
  const ids = fam.fx().filter((id) => EFFECTS[id]); const count = Math.min(COUNT[level] ?? 1, ids.length); const chosen = [];
  while (chosen.length < count) { const id = ids[Math.floor(r() * ids.length)]; if (!chosen.includes(id)) chosen.push(id); }
  return chosen.map((id) => { const params = { ...EFFECTS[id].intensity(clamp(t + (r() - 0.5) * 0.1, 0, 1)) }; if (id === 'feedbacklab') { params.excite = 0.2; params.mix = Math.max(params.mix ?? 0.6, 0.7); } return { type: id, params }; });
}

/**
 * Mutation : input = { L, R, sr } → { L, R, sr, node } ; `node` est l'entrée de lignée.
 * La sortie est normalisée à −1 dBFS crête et son niveau reste cohérent (≈ −18 dBFS RMS visé, borné par la crête).
 */
export function mutate(input, { family, level = 'MED', seed = 1, parent = null, name = '' } = {}) {
  const sr = input.sr || 48000; let plan = planMutation({ family, level, seed }), out = null, tries = 0;
  while (tries < 4) {
    const e = new Engine(sr, seed + tries); const id = e.addSource('sample', { params: { level: 0 } }); e.setSample(id, input.L, input.R || input.L, false);
    for (const p of plan) e.addFx(p.type, { params: p.params }); e.setMaster({ level: 0, ceiling: 0 });
    const r = e.render(input.L.length / sr, { tail: TAIL[family] ?? 0.5 });
    let ss = 0, pk = 0; for (let i = 0; i < r.L.length; i++) { ss += r.L[i] * r.L[i] + r.R[i] * r.R[i]; pk = Math.max(pk, Math.abs(r.L[i]), Math.abs(r.R[i])); }
    const rmsv = Math.sqrt(ss / (2 * r.L.length)); if (rmsv > 1e-4 && pk < 1e4 && !e.meters().panicked) { out = { r, pk, rms: rmsv }; break; }
    tries++; plan = planMutation({ family, level: 'HIGH', seed: seed + 100 + tries });
  }
  if (!out) throw new Error('mutation silencieuse : aucun résultat exploitable');
  const g = Math.min(10 ** (-1 / 20) / out.pk, 10 ** (-18 / 20) / out.rms * 1.0 > 1e3 ? 1e3 : 10 ** (-18 / 20) / out.rms);
  const L = out.r.L, R = out.r.R; const gg = Math.min(g, 10 ** (-1 / 20) / out.pk); for (let i = 0; i < L.length; i++) { L[i] *= gg; R[i] *= gg; }
  const node = { id: 'mut-' + seed + '-' + family + '-' + level, parent, family, level, seed, plan, name: name || `${MUTATION_FAMILIES[family].label} ${level}`, created: Date.now() };
  return { L, R, sr, node };
}
/** Chemin racine → nœud dans un arbre plat de nœuds de lignée. */
export function lineagePath(nodes, id) { const by = new Map(nodes.map((n) => [n.id, n])); const path = []; let cur = by.get(id); while (cur) { path.unshift(cur); cur = cur.parent ? by.get(cur.parent) : null; } return path; }
export function lineageChildren(nodes, id) { return nodes.filter((n) => n.parent === id); }
