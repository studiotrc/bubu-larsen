// 20 presets d'usine du Noise Generator : états complets du moteur (sources, chaîne, modulation, macros, master).
// Chaque preset est vérifié par test : audible, sous le plafond, et timbralement distinct de tous les autres.
// Le niveau master de chaque preset est calibré pour ≈ −20 dBFS RMS (valeurs MASTER_DB).
const S = (type, params = {}, on = true) => ({ type, on, params });
const F = (type, params = {}, o = {}) => ({ type, on: true, mix: 1, inDb: 0, outDb: 0, par: false, ...o, params });
const mk = (id, name, category, desc, { sources, chain, mods = [], routes = [], macros = {} }) => ({ id, name, category, desc, build: () => {
  const st = { v: 1, seed: 1000 + id.length * 7 + name.length, bpm: 120, master: { level: MASTER_DB[id] ?? 0, ceiling: -1 },
    sources: sources.map((s, i) => ({ id: 'src' + (i + 1), ...s })), chain: chain.map((f, i) => ({ id: 'fx' + (i + 1), ...f })),
    mods: mods.map((m, i) => ({ id: 'mod' + (i + 1), ...m })), routes: routes.map(([m, fx, param, amount]) => ({ src: 'mod' + m, slot: 'fx' + fx, param, amount })),
    macros: ['grain', 'dirt', 'chaos', 'pressure', 'decay', 'density', 'instability', 'depth'].map((k) => ({ id: k, value: macros[k] || 0, targets: [] })) };
  return st;
} });

export const MASTER_DB = {
  'rusted-machine': -15.5, 'metal-pressure': -6.9, 'industrial-collapse': 8.7, 'mechanical-pulse': -9.3, 'white-collapse': -5, 'radio-abyss': 0, 'broken-signal': -4.2, 'static-wall': -10.7,
  'distant-feedback': -2.3, 'fuzz-abyss': -9.2, 'subsonic-pressure': -0.8, 'crushed-amplifier': -8.2, 'granular-ghost': -8.4, 'unstable-resonance': 0, 'melting-frequency': 8.4,
  'chaotic-matter': 3.5, 'infinite-decay': 1.3, 'hollow-resonance': 12, 'dark-atmosphere': -6.2, 'frozen-signal': 9.3,
};

export const FACTORY_PRESETS = [
  // ---------- INDUSTRIEL ----------
  mk('rusted-machine', 'Rusted Machine', 'INDUSTRIEL', 'Presse rouillée : grondement mécanique, chocs métalliques, résolution rongée.', {
    sources: [S('industrial', { pitch: 48, grit: 0.7, filter: 700, movement: 0.5 }), S('impulses', { rate: 5, freq: 520, q: 22, regularity: 0.7, level: -20 })],
    chain: [F('bitcrusher', { bits: 8, mix: 0.7 }), F('metalreverb', { size: 0.5, decay: 0.7, mix: 0.4 }), F('tape', { drive: 14, mix: 0.8 })],
    mods: [{ type: 'lfo', params: { rate: 0.2, shape: 1 } }], routes: [[1, 2, 'size', 0.3]] }),
  mk('metal-pressure', 'Metal Pressure', 'INDUSTRIEL', 'Cuve sous pression : métal résonant écrasé, peigne grave.', {
    sources: [S('metal', { pitch: 140, decay: 4, inharm: 0.7, rate: 6 }), S('rumble', { frequency: 34, depth: 0.7, level: -18 })],
    chain: [F('heavy', { drive: 30, mix: 1 }), F('comb', { freq: 220, feedback: 0.8, mix: 0.45 }), F('saturation', { drive: 10, mix: 1 })] }),
  mk('industrial-collapse', 'Industrial Collapse', 'INDUSTRIEL', 'Effondrement : drone tordu, repli d’onde, queue qui ne finit pas.', {
    sources: [S('industrial', { pitch: 35, grit: 0.95, detune: 60, movement: 0.8 }), S('distnoise', { drive: 28, fold: 0.7, level: -22 })],
    chain: [F('fuzzarch', { stage1: 7, stage2: 9, stage3: 0, stage4: 0, drive: 36 }), F('samplerate', { rate: 5000, mix: 0.6 }), F('infinitedecay', { decay: 0.9, mix: 0.5 })] }),
  mk('mechanical-pulse', 'Mechanical Pulse', 'INDUSTRIEL', 'Pouls de machine : clics réguliers, delay saturé, ronflement secteur.', {
    sources: [S('impulses', { rate: 4, regularity: 0.97, freq: 150, q: 6, level: -12 }), S('hum', { mains: 0, harmonics: 0.7, level: -26 })],
    chain: [F('delay', { time: 250, feedback: 0.55, mix: 0.5 }), F('hardclip', { drive: 18, threshold: 0.4, mix: 1 }), F('lowpass', { cutoff: 2400, mix: 1 })],
    mods: [{ type: 'steps', params: { mode: 1, div: 3, glide: 0.05 } }], routes: [[1, 3, 'cutoff', 0.4]] }),
  // ---------- NOISE ----------
  mk('white-collapse', 'White Collapse', 'NOISE', 'Bruit blanc réduit en poussière numérique, spectre décalé.', {
    sources: [S('white', { lowcut: 300, level: -12 })],
    chain: [F('bitcrusher', { bits: 4, mix: 1 }), F('freqshift', { shift: 180, feedback: 0.4, mix: 0.5 }), F('spectral', { blur: 0.4, smear: 0.7, mix: 1 })] }),
  mk('radio-abyss', 'Radio Abyss', 'NOISE', 'Onde courte perdue dans une grande salle sourde.', {
    sources: [S('radiostatic', { center: 1800, crackle: 0.6, whistle: 0.7 }), S('pink', { level: -30 })],
    chain: [F('wowflutter', { depth: 0.6, mix: 1 }), F('reverb', { size: 0.95, damp: 0.7, mix: 0.7 }), F('lowpass', { cutoff: 3200, mix: 1 })] }),
  mk('broken-signal', 'Broken Signal', 'NOISE', 'Signal haché : coupures, corruption numérique, glitchs.', {
    sources: [S('unstable', { pitch: 420, glitch: 4, instability: 0.8 }), S('radiostatic', { crackle: 0.95, level: -22 })],
    chain: [F('dropouts', { depth: 1, mix: 1 }), F('digital', { corrupt: 0.7, severity: 0.7, mix: 1 }), F('glitch', { chance: 0.6, mix: 0.8 })] }),
  mk('static-wall', 'Static Wall', 'NOISE', 'Mur de statique saturé, large et dense.', {
    sources: [S('white', { level: -14, width: 1 }), S('pink', { level: -12, width: 1 }), S('brown', { level: -16, width: 1 })],
    chain: [F('overdrive', { drive: 36, mix: 1 }), F('hardclip', { drive: 12, mix: 1 }), F('highpass', { cutoff: 120, mix: 1 })] }),
  // ---------- DOOM / SLUDGE ----------
  mk('distant-feedback', 'Distant Feedback', 'DOOM / SLUDGE', 'Larsen de très loin, qui monte lentement, voilé par la salle.', {
    sources: [S('feedback', { freq: 110, resonance: 0.8, drive: 3 })],
    chain: [F('feedbacklab', { mode: 1, gain: 0.8, pitch: 110, excite: 0.2, mix: 0.7 }), F('lowpass', { cutoff: 1800, mix: 1 }), F('reverb', { size: 0.95, mix: 0.6 })],
    mods: [{ type: 'randmod', params: { rate: 0.08, smooth: 1 } }], routes: [[1, 1, 'gain', 0.15]] }),
  mk('fuzz-abyss', 'Fuzz Abyss', 'DOOM / SLUDGE', 'Basse dent de scie dans un gouffre de fuzz et de réverbération.', {
    sources: [S('analog', { wave: 0, pitch: 41, voices: 5, detune: 26, sub: 0.6 })],
    chain: [F('fuzzarch', { stage1: 5, stage2: 4, stage3: 7, stage4: 0, drive: 42, tone: 3500 }), F('reverb', { size: 1, damp: 0.5, mix: 0.45 })] }),
  mk('subsonic-pressure', 'Subsonic Pressure', 'DOOM / SLUDGE', 'Pression sous 60 Hz : on la sent plus qu’on ne l’entend.', {
    sources: [S('rumble', { frequency: 29, depth: 1, harmonics: 0.15 }), S('red', { level: -22 })],
    chain: [F('saturation', { drive: 12, mix: 1 }), F('lowpass', { cutoff: 170, mix: 1 }), F('pitchshift', { semitones: -12, mix: 0.35 })] }),
  mk('crushed-amplifier', 'Crushed Amplifier', 'DOOM / SLUDGE', 'Ampli de répète poussé jusqu’à l’agonie, médiums mâchés.', {
    sources: [S('analog', { wave: 1, pitch: 82, voices: 2, detune: 8 }), S('brown', { level: -26 })],
    chain: [F('fuzzarch', { stage1: 6, stage2: 1, stage3: 8, stage4: 0, drive: 50, tone: 2600 }), F('resonant', { cutoff: 900, res: 0.7, mix: 0.6 })] }),
  // ---------- EXPÉRIMENTAL ----------
  mk('granular-ghost', 'Granular Ghost', 'EXPÉRIMENTAL', 'Fantômes de grains : poussière tonale éparpillée et inversée.', {
    sources: [S('granularnoise', { size: 60, tonality: 0.8, pitch: 520 }), S('pink', { level: -32 })],
    chain: [F('granulardestroyer', { destroy: 0.2, spray: 7, reverse: 0.4, density: 24, mix: 0.9 }), F('reverb', { size: 0.8, mix: 0.4 })] }),
  mk('unstable-resonance', 'Unstable Resonance', 'EXPÉRIMENTAL', 'Résonance qui ne tient pas en place, retards titubants.', {
    sources: [S('unstable', { pitch: 260, instability: 0.9 }), S('metal', { pitch: 330, level: -24 })],
    chain: [F('resonant', { cutoff: 1200, res: 0.9, mix: 1 }), F('unstabledelay', { time: 310, feedback: 0.7, chaos: 0.8, mix: 0.6 })],
    mods: [{ type: 'chaosmod', params: { rate: 1.5, smooth: 0.8 } }], routes: [[1, 1, 'cutoff', 0.35]] }),
  mk('melting-frequency', 'Melting Frequency', 'EXPÉRIMENTAL', 'Un sinus qui fond : décalage spiralé et voyelles mouvantes.', {
    sources: [S('analog', { wave: 3, pitch: 220, voices: 3, detune: 6 })],
    chain: [F('freqshift', { shift: 35, feedback: 0.6, mix: 0.8 }), F('pitchshift', { semitones: -7, feedback: 0.4, mix: 0.6 }), F('formant', { vowel: 1, mix: 0.8 })],
    mods: [{ type: 'lfo', params: { rate: 0.12, shape: 0 } }], routes: [[1, 3, 'vowel', 0.6]] }),
  mk('chaotic-matter', 'Chaotic Matter', 'EXPÉRIMENTAL', 'Matière chaotique : système de Lorenz, spectre brouillé, modulation en anneau.', {
    sources: [S('chaos', { system: 0, chaos: 0.9, pitch: 180, fmdepth: 0.8 }), S('impulses', { rate: 14, regularity: 0.1, level: -24 })],
    chain: [F('spectral', { scramble: 0.6, smear: 0.5, shift: 6, mix: 1 }), F('ringmod', { freq: 330, mix: 0.6 }), F('glitch', { chance: 0.4, mix: 0.6 })],
    mods: [{ type: 'chaosmod', params: { rate: 2, smooth: 0.4 } }], routes: [[1, 2, 'freq', 0.5]] }),
  // ---------- AMBIANT / DRONE ----------
  mk('infinite-decay', 'Infinite Decay', 'AMBIANT / DRONE', 'Une note du ronflement secteur qui ne meurt jamais.', {
    sources: [S('hum', { mains: 1, harmonics: 0.3, level: -18 }), S('pink', { level: -34 })],
    chain: [F('infinitedecay', { decay: 1, size: 1, damp: 0.4, mix: 0.9 }), F('delay', { time: 700, feedback: 0.6, mix: 0.4 })] }),
  mk('hollow-resonance', 'Hollow Resonance', 'AMBIANT / DRONE', 'Tuyau creux : métal long, peigne accordé, voyelle sombre.', {
    sources: [S('metal', { pitch: 98, decay: 8, inharm: 0.4, bright: 0.3 })],
    chain: [F('comb', { freq: 98, feedback: 0.85, mix: 0.6 }), F('formant', { vowel: 3, mix: 0.7 }), F('reverb', { size: 0.9, mix: 0.5 })] }),
  mk('dark-atmosphere', 'Dark Atmosphere', 'AMBIANT / DRONE', 'Atmosphère noire : drone rouge étouffé, nappe à trois voix.', {
    sources: [S('red', { level: -18 }), S('industrial', { pitch: 30, filter: 300, grit: 0.2, level: -20 })],
    chain: [F('lowpass', { cutoff: 900, mix: 1 }), F('infinitedrone', { voices: 3, intervals: 2, detune: 14, mix: 0.8 }), F('reverb', { size: 1, damp: 0.6, mix: 0.5 })] }),
  mk('frozen-signal', 'Frozen Signal', 'AMBIANT / DRONE', 'Un instant de signal figé, étiré en cristal stéréo.', {
    sources: [S('analog', { wave: 3, pitch: 330, voices: 4, detune: 18, level: -20 }), S('pink', { level: -30 })],
    chain: [F('freeze', { hold: 1, size: 600, smear: 0.5, mix: 0.9 }), F('spectral', { freeze: 1, smear: 0.4, mix: 0.7 }), F('stereomod', { mode: 1, depth: 0.9, rate: 0.2, mix: 1 })] }),
];
export const presetById = (id) => FACTORY_PRESETS.find((p) => p.id === id);
