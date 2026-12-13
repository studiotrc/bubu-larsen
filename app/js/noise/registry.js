// Registre unique des effets du laboratoire (toutes familles) et des sources ; tables de correspondance pour les macros.
import { DIST_FX, DEGRADE_FX } from './fx-dist.js';
import { FREQ_FX } from './fx-freq.js';
import { TIME_FX } from './fx-time.js';
import { FEEDBACK_FX } from './feedback.js';
import { GRAIN_FX } from './granular.js';
import { DRONE_FX } from './drone.js';
import { SPECTRAL_FX } from './spectral.js';
import { FUZZ_ARCH } from './fuzzarch.js';
import { SOURCES } from './sources.js';

export const EFFECTS = { ...DIST_FX, ...DEGRADE_FX, ...FREQ_FX, ...TIME_FX, ...FEEDBACK_FX, ...GRAIN_FX, ...DRONE_FX, ...SPECTRAL_FX, ...FUZZ_ARCH };
export { SOURCES };
export const FAMILIES = ['fuzz', 'degrade', 'filter', 'time', 'grain', 'feedback', 'spectral', 'modulation', 'resonance'];
export const effectsOfFamily = (fam) => Object.values(EFFECTS).filter((d) => d.family === fam);

/** Macros : poids (en unités normalisées par unité de macro) appliqués à tout paramètre de ce nom présent dans la chaîne. */
export const MACROS = [
  { id: 'grain', label: 'GRAIN', w: { density: 0.6, spray: 0.5, scatter: 0.5, destroy: 0.4, chance: 0.4, reverse: 0.3, crackle: 0.4, pop: 0.4, stutter: 0.3 } },
  { id: 'dirt', label: 'DIRT', w: { drive: 0.5, bits: -0.6, grit: 0.5, hiss: 0.4, warmth: 0.3, corrupt: 0.4, severity: 0.4, fold: -0.4, threshold: -0.4, sag: 0.4, input: 0.3 } },
  { id: 'chaos', label: 'CHAOS', w: { chaos: 0.6, wobble: 0.5, drift: 0.5, chance: 0.4, scramble: 0.5, corrupt: 0.3, spray: 0.3 } },
  { id: 'pressure', label: 'PRESSURE', w: { drive: 0.35, sag: 0.5, input: 0.3, res: 0.3, gain: 0.3 } },
  { id: 'decay', label: 'DECAY', w: { feedback: 0.4, decay: 0.5, size: 0.4, damp: -0.3 } },
  { id: 'density', label: 'DENSITY', w: { density: 0.5, taps: 0.5, crackle: 0.4, amount: 0.5, pop: 0.3, voices: 0.5 } },
  { id: 'instability', label: 'INSTABILITY', w: { instab: 0.6, wow: 0.5, flutter: 0.5, wobble: 0.4, drift: 0.3, detune: 0.5, chaos: 0.3 } },
  { id: 'depth', label: 'DEPTH', w: { depth: 0.5, width: 0.3, spread: 0.3, size: 0.2, evolve: 0.3 } },
];
/** Traitement de repli quand aucun paramètre de la chaîne ne répond à la macro : garantit qu'elle s'entend toujours. */
export const MACRO_FALLBACK = {
  grain: { fx: 'granulardestroyer', set: { destroy: 0.5, density: 30, mix: 1 }, mixFrom: 'mix' },
  dirt: { fx: 'saturation', set: { drive: 22, level: -8 }, mixFrom: 'mix' },
  chaos: { fx: 'glitch', set: {}, mixFrom: 'mix' },
  pressure: { fx: 'heavy', set: { drive: 20, level: -10 }, mixFrom: 'mix' },
  decay: { fx: 'reverb', set: { size: 0.9, damp: 0.4 }, mixFrom: 'mix', scale: 0.6 },
  density: { fx: 'staticfx', set: {}, mixFrom: 'mix' },
  instability: { fx: 'wowflutter', set: {}, mixFrom: 'mix' },
  depth: { fx: 'stereomod', set: { mode: 2, depth: 0.9 }, mixFrom: 'mix' },
};
