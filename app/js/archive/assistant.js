// Assistant sonore de TONE ARCHIVE — module PUR (aucun DOM), 100 % hors connexion, à base de règles.
// Il ne recommande QUE du matériel présent dans l'inventaire (fiches « EN SERVICE ») et ne propose des réglages
// que pour les potards réellement déclarés sur chaque fiche. Ce qui manque est signalé, jamais inventé.

export const ROLES = {
  tuner: 'ACCORDEUR', wah: 'WAH', comp: 'COMPRESSEUR', fuzz: 'FUZZ', boost: 'BOOSTER', overdrive: 'OVERDRIVE', dist: 'DISTORSION', gate: 'NOISE GATE',
  eq: 'ÉGALISEUR', pitch: 'PITCH / OCTAVE', filter: 'FILTRE / ENVELOPPE', mod: 'MODULATION', delay: 'DELAY', reverb: 'REVERB', looper: 'LOOPER',
  amp: 'AMPLI', cab: 'BAFFLE', mic: 'MICRO / INTERFACE',
};
/** Ordre physique du signal : de la guitare vers le micro. */
export const ORDER = { tuner: 0, wah: 1, comp: 2, fuzz: 3, boost: 4, overdrive: 5, dist: 6, gate: 7, eq: 8, pitch: 9, filter: 10, mod: 11, delay: 12, reverb: 13, looper: 14, amp: 20, cab: 21, mic: 22 };
/** Rôles qui vont dans la boucle d'effets de l'ampli, si l'utilisateur dit en avoir une. */
export const LOOP_ROLES = ['mod', 'delay', 'reverb'];

export const UNIVERSES = {
  doom: { label: 'DOOM', desc: 'Lent, lourd, épais : fuzz massif, basses pleines, grandes ambiances.' },
  sludge: { label: 'SLUDGE', desc: 'Sale et collant : fuzz + distorsion, médiums mordants, un peu d’espace.' },
  crust: { label: 'CRUST', desc: 'Rapide et sec : distorsion tendue, gate serré, rien de flou.' },
  postmetal: { label: 'POST-METAL', desc: 'Murs de son et espace : delay et reverb en avant, gain moyen.' },
  industrial: { label: 'INDUSTRIAL', desc: 'Métallique et agressif : distorsion dure, filtres, pitch, gate net.' },
  experimental: { label: 'EXPERIMENTAL', desc: 'Tout peut bouger : fuzz, filtres, pitch, boucles et feedback.' },
};
export const GOALS = { none: 'AUCUN', heavy: 'PLUS LOURD', clear: 'PLUS CLAIR', tight: 'PLUS SERRÉ', noise: 'PLUS DE BRUIT' };

// ---------- classification du matériel ----------
const KEYWORDS = [
  ['tuner', /tuner|accordeur|polytune|\bpt-?\d/],
  ['gate', /\bgate\b|noise ?(gate|suppress|reduc)|\bns-?2\b|decimator|\bisp\b/],
  ['comp', /compress|\bcomp\b|dyna ?comp|\bcs-?\d|sustainer/],
  ['wah', /\bwah\b|cry ?baby|crybaby/],
  ['fuzz', /fuzz|muff|rams? ?head|tone ?bender|fuzz ?face|\bffm\b|\bhawk\b|\bnobels\b|sunn/],
  ['boost', /\bboost|\bbooster|\blpb\b|\bep ?booster|clean ?boost/],
  ['overdrive', /overdrive|screamer|\bts-?\d|\bts9\b|klon|blues ?driver|\bbd-?2\b|\bod-?\d|\bsd-?1\b|\bdrive\b/],
  ['dist', /distortion|\brat\b|pro ?co|\bds-?[12]\b|\bmt-?2\b|metal ?zone|\bhm-?2\b|heavy ?metal|\bdist\b|\bsd-?9\b|\bmetal\b|\bdirt\b/],
  ['eq', /\beq\b|equali[sz]|graphic|\bge-?7\b|parametric/],
  ['pitch', /pitch|octav|whammy|harmon|\bpog\b|\bhog\b|shift/],
  ['filter', /filter|envelope|auto-?wah|q-?tron|mutron|sample.*hold|ring ?mod|\bring\b|bit ?crush|crusher/],
  ['mod', /chorus|phas|flang|trem|vibe|rotary|small ?stone|vibrato|\bce-?\d\b|\bmod\b/],
  ['delay', /delay|echo|\bdd-?\d+|\bdl4\b|\bmemory\b|\bdm-?2\b|repeat/],
  ['reverb', /reverb|\brv-?\d|\bspring\b|holy ?grail|bigsky|flint|hall of fame|shimmer|\bambient|blackhole|\bspace\b/],
  ['looper', /loop|jam ?man|\brc-?\d/],
];
const normalize = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Famille d'un réglage d'après son nom (selon le rôle de la pédale : « Time » = délai pour un delay, durée pour une reverb). */
export function knobKind(name, role = '') {
  const n = normalize(name);
  if (/presence/.test(n)) return 'presence';
  if (/thresh|seuil|\bgate\b|\bsens\b/.test(n)) return 'threshold';
  if (/feedback|repeat|regen|fdbk/.test(n)) return 'feedback';
  if (/\bmix\b|blend|wet|dry|e\.?level|effect/.test(n)) return 'mix';
  if (/decay|size|room|hall/.test(n)) return 'decay';
  if (/\btime\b|temps/.test(n)) return role === 'reverb' ? 'decay' : 'time';
  if (/\brate\b|speed|vitesse/.test(n)) return 'rate';
  if (/depth|intensity|profondeur/.test(n)) return 'depth';
  if (/ratio/.test(n)) return 'ratio';
  if (/attack|attaque/.test(n)) return 'attack';
  if (/sustain/.test(n)) return role === 'comp' ? 'sustain' : 'gain';
  if (/freq|cutoff|\bres\b|resonance|resonanc/.test(n)) return 'freq';
  if (/bass|basse|\blow\b|\bgraves?\b/.test(n)) return 'bass';
  if (/\bmid|\bmed|medium/.test(n)) return 'mid';
  if (/treble|aigu|\bhigh\b|\btop\b|bright/.test(n)) return 'treble';
  if (/gain|drive|dist|fuzz|overdrive|saturation|crunch|\bshape\b/.test(n)) return 'gain';
  if (/level|volume|\bvol\b|output|\bout\b|master/.test(n)) return 'level';
  if (/tone|filter|contour|colou?r/.test(n)) return 'tone';
  return null;
}

/** { role, confidence } : « nom » (mots-clés du nom/marque), « réglages » (déduit des potards), sinon role null. */
export function classify(g) {
  if (!g) return { role: null, confidence: 'inconnu' };
  if (g.category === 'amp') return { role: 'amp', confidence: 'catégorie' };
  if (g.category === 'cab') return { role: 'cab', confidence: 'catégorie' };
  if (g.category === 'mic') return { role: 'mic', confidence: 'catégorie' };
  if (g.category !== 'pedal') return { role: null, confidence: 'inconnu' };
  const text = normalize(`${g.brand || ''} ${g.name || ''}`);
  for (const [role, re] of KEYWORDS) if (re.test(text)) return { role, confidence: 'nom' };
  const kinds = new Set((g.controls || []).map((c) => knobKind(c.name)));
  const has = (...k) => k.some((x) => kinds.has(x));
  if (has('threshold') && has('ratio', 'attack')) return { role: 'comp', confidence: 'réglages' };
  if (has('threshold')) return { role: 'gate', confidence: 'réglages' };
  if (has('feedback') || (has('time') && has('mix'))) return { role: 'delay', confidence: 'réglages' };
  if (has('decay')) return { role: 'reverb', confidence: 'réglages' };
  if (has('rate') && has('depth')) return { role: 'mod', confidence: 'réglages' };
  if (has('gain')) return { role: 'dist', confidence: 'réglages' };
  return { role: null, confidence: 'inconnu' };
}

// ---------- profils d'univers ----------
// need : essential (signalé s'il manque) | wanted | optional ; on:false = utilisée mais coupée ; avoid = coupée d'office. set : famille de réglage → fraction 0..1.
const U = (o) => o;
const PROFILES = {
  doom: {
    fuzz: U({ need: 'essential', max: 1, set: { gain: 0.75, level: 0.6, tone: 0.35, bass: 0.65, mid: 0.4 } }),
    boost: U({ need: 'optional', on: false, set: { gain: 0.5, level: 0.55 } }),
    dist: U({ need: 'optional', max: 1, set: { gain: 0.55, level: 0.5, tone: 0.4, bass: 0.6, mid: 0.5 } }),
    overdrive: U({ need: 'optional', on: false, set: { gain: 0.3, level: 0.6, tone: 0.45 } }),
    comp: U({ need: 'optional', on: false, set: { sustain: 0.6, level: 0.5, attack: 0.4, ratio: 0.5 } }),
    gate: U({ need: 'wanted', set: { threshold: 0.3 } }),
    eq: U({ need: 'optional', on: false, set: { bass: 0.55, mid: 0.45, treble: 0.4 } }),
    mod: U({ need: 'optional', on: false, set: { rate: 0.2, depth: 0.35, mix: 0.3 } }),
    delay: U({ need: 'optional', set: { time: 0.5, feedback: 0.3, mix: 0.2 } }),
    reverb: U({ need: 'wanted', set: { decay: 0.7, mix: 0.3, tone: 0.4 } }),
    pitch: U({ need: 'optional', on: false, set: { mix: 0.3 } }), filter: U({ need: 'optional', on: false, set: { freq: 0.4, mix: 0.4 } }),
    wah: U({ need: 'optional', on: false, set: {} }), looper: U({ need: 'optional', on: false, set: {} }),
  },
  sludge: {
    fuzz: U({ need: 'wanted', max: 1, set: { gain: 0.65, level: 0.6, tone: 0.45, bass: 0.55, mid: 0.55 } }),
    boost: U({ need: 'optional', on: false, set: { gain: 0.5, level: 0.55 } }),
    dist: U({ need: 'essential', max: 1, set: { gain: 0.65, level: 0.5, tone: 0.5, bass: 0.55, mid: 0.6 } }),
    overdrive: U({ need: 'optional', on: true, max: 1, set: { gain: 0.25, level: 0.7, tone: 0.5 } }),
    comp: U({ need: 'optional', on: false, set: { sustain: 0.55, level: 0.5, attack: 0.45, ratio: 0.5 } }),
    gate: U({ need: 'wanted', set: { threshold: 0.35 } }),
    eq: U({ need: 'optional', on: false, set: { bass: 0.5, mid: 0.6, treble: 0.45 } }),
    mod: U({ need: 'optional', on: false, set: { rate: 0.25, depth: 0.4, mix: 0.3 } }),
    delay: U({ need: 'optional', on: false, set: { time: 0.25, feedback: 0.2, mix: 0.15 } }),
    reverb: U({ need: 'optional', set: { decay: 0.45, mix: 0.2, tone: 0.45 } }),
    pitch: U({ need: 'optional', on: false, set: { mix: 0.25 } }), filter: U({ need: 'optional', on: false, set: { freq: 0.45, mix: 0.4 } }),
    wah: U({ need: 'optional', on: false, set: {} }), looper: U({ need: 'optional', on: false, set: {} }),
  },
  crust: {
    overdrive: U({ need: 'wanted', max: 1, set: { gain: 0.25, level: 0.8, tone: 0.55 } }),
    boost: U({ need: 'optional', on: true, max: 1, set: { gain: 0.5, level: 0.7 } }),
    dist: U({ need: 'essential', max: 1, set: { gain: 0.8, level: 0.55, tone: 0.55, bass: 0.45, mid: 0.6, treble: 0.55 } }),
    fuzz: U({ need: 'optional', on: false, set: { gain: 0.6, level: 0.55, tone: 0.55 } }),
    gate: U({ need: 'essential', set: { threshold: 0.45 } }),
    eq: U({ need: 'optional', on: false, set: { bass: 0.4, mid: 0.6, treble: 0.55 } }),
    comp: U({ need: 'optional', on: false, set: { sustain: 0.4, level: 0.5, attack: 0.5, ratio: 0.5 } }),
    delay: U({ need: 'avoid', set: { time: 0.2, feedback: 0.1, mix: 0.1 } }), reverb: U({ need: 'avoid', set: { decay: 0.2, mix: 0.1 } }),
    mod: U({ need: 'avoid', set: { rate: 0.3, depth: 0.3, mix: 0.2 } }), pitch: U({ need: 'avoid', set: { mix: 0.2 } }),
    filter: U({ need: 'avoid', set: {} }), wah: U({ need: 'optional', on: false, set: {} }), looper: U({ need: 'avoid', set: {} }),
  },
  postmetal: {
    overdrive: U({ need: 'wanted', max: 1, set: { gain: 0.35, level: 0.65, tone: 0.5 } }),
    boost: U({ need: 'optional', on: false, set: { gain: 0.45, level: 0.55 } }),
    dist: U({ need: 'optional', on: false, max: 1, set: { gain: 0.5, level: 0.5, tone: 0.5, bass: 0.5, mid: 0.5 } }),
    fuzz: U({ need: 'optional', max: 1, set: { gain: 0.55, level: 0.55, tone: 0.5, bass: 0.55 } }),
    gate: U({ need: 'optional', on: false, set: { threshold: 0.2 } }),
    comp: U({ need: 'optional', on: false, set: { sustain: 0.6, level: 0.5, attack: 0.4, ratio: 0.5 } }),
    eq: U({ need: 'optional', on: false, set: { bass: 0.5, mid: 0.5, treble: 0.5 } }),
    mod: U({ need: 'wanted', max: 1, set: { rate: 0.3, depth: 0.5, mix: 0.4 } }),
    delay: U({ need: 'essential', max: 1, set: { time: 0.6, feedback: 0.55, mix: 0.45 } }),
    reverb: U({ need: 'essential', max: 1, set: { decay: 0.8, mix: 0.5, tone: 0.5 } }),
    pitch: U({ need: 'optional', on: false, set: { mix: 0.3 } }), filter: U({ need: 'optional', on: false, set: { freq: 0.5, mix: 0.4 } }),
    wah: U({ need: 'optional', on: false, set: {} }), looper: U({ need: 'optional', on: false, set: {} }),
  },
  industrial: {
    dist: U({ need: 'essential', max: 1, set: { gain: 0.85, level: 0.5, tone: 0.6, bass: 0.5, mid: 0.55, treble: 0.6 } }),
    fuzz: U({ need: 'optional', max: 1, set: { gain: 0.7, level: 0.5, tone: 0.6 } }),
    overdrive: U({ need: 'optional', on: false, set: { gain: 0.3, level: 0.6, tone: 0.5 } }),
    boost: U({ need: 'optional', on: false, set: { gain: 0.5, level: 0.6 } }),
    gate: U({ need: 'essential', set: { threshold: 0.5 } }),
    filter: U({ need: 'wanted', set: { freq: 0.6, mix: 0.5 } }),
    pitch: U({ need: 'wanted', set: { mix: 0.4 } }),
    eq: U({ need: 'optional', on: false, set: { bass: 0.45, mid: 0.6, treble: 0.6 } }),
    comp: U({ need: 'optional', on: false, set: { sustain: 0.5, level: 0.5, attack: 0.5, ratio: 0.6 } }),
    mod: U({ need: 'optional', on: false, set: { rate: 0.5, depth: 0.6, mix: 0.4 } }),
    delay: U({ need: 'optional', on: false, set: { time: 0.3, feedback: 0.6, mix: 0.3 } }), reverb: U({ need: 'optional', on: false, set: { decay: 0.3, mix: 0.2 } }),
    wah: U({ need: 'optional', on: false, set: {} }), looper: U({ need: 'optional', on: false, set: {} }),
  },
  experimental: {
    fuzz: U({ need: 'wanted', max: 1, set: { gain: 0.8, level: 0.5, tone: 0.6 } }),
    dist: U({ need: 'optional', max: 1, set: { gain: 0.7, level: 0.5, tone: 0.55, bass: 0.5, mid: 0.5 } }),
    overdrive: U({ need: 'optional', on: false, set: { gain: 0.4, level: 0.6, tone: 0.5 } }),
    boost: U({ need: 'optional', on: false, set: { gain: 0.5, level: 0.6 } }),
    filter: U({ need: 'wanted', set: { freq: 0.5, mix: 0.6 } }),
    pitch: U({ need: 'wanted', set: { mix: 0.5 } }),
    mod: U({ need: 'optional', set: { rate: 0.6, depth: 0.8, mix: 0.6 } }),
    delay: U({ need: 'wanted', set: { time: 0.7, feedback: 0.75, mix: 0.5 } }),
    reverb: U({ need: 'optional', set: { decay: 0.85, mix: 0.6, tone: 0.5 } }),
    looper: U({ need: 'optional', on: true, set: {} }),
    gate: U({ need: 'optional', on: false, set: { threshold: 0.15 } }),
    comp: U({ need: 'optional', on: false, set: { sustain: 0.5, level: 0.5, attack: 0.5, ratio: 0.5 } }),
    eq: U({ need: 'optional', on: false, set: { bass: 0.5, mid: 0.5, treble: 0.5 } }), wah: U({ need: 'optional', on: true, set: {} }),
  },
};
// Affinité de nom par univers : départage deux pédales du même rôle (jamais une raison d'ajouter du matériel absent).
const AFFINITY = {
  doom: /muff|sunn|fuzz|rams|bender|orange/, sludge: /muff|\brat\b|fuzz|ds-?1|dist/, crust: /\brat\b|ds-?1|hm-?2|mt-?2|metal|dist|proco/,
  postmetal: /delay|reverb|bigsky|dd-?\d|hall|flint|holy|shimmer/, industrial: /dist|fuzz|crush|ring|filter|pitch|metal/, experimental: /ring|filter|pitch|loop|crush|whammy|octav/,
};
const DELTAS = {
  heavy: { gain: 0.1, bass: 0.1, treble: -0.1, tone: -0.1, level: 0.05 },
  clear: { gain: -0.2, treble: 0.1, mid: 0.1, bass: -0.1, tone: 0.1, decay: -0.1 },
  tight: { bass: -0.15, threshold: 0.1, gain: -0.05, decay: -0.2, mix: -0.1, feedback: -0.1 },
  noise: { feedback: 0.2, mix: 0.15, depth: 0.2, rate: 0.1, gain: 0.1 },
};
const WHY = {
  gain: 'quantité de saturation', level: 'niveau à égaliser avec la pédale coupée', tone: 'couleur : plus bas = plus sombre', bass: 'épaisseur des graves', mid: 'présence dans le mix',
  treble: 'mordant / définition', presence: 'définition de l’attaque', mix: 'dosage de l’effet', time: 'durée entre les répétitions', feedback: 'nombre de répétitions', rate: 'vitesse du mouvement',
  depth: 'profondeur du mouvement', decay: 'longueur de la queue', threshold: 'seuil de coupure (plus haut = plus agressif sur le bruit)', ratio: 'force de la compression', attack: 'attaque avant compression',
  sustain: 'durée de la note', freq: 'zone de fréquence travaillée', res: 'résonance',
};
const GOAL_NOTE = { heavy: 'plus de gain et de graves, aigus adoucis', clear: 'moins de gain, plus de définition', tight: 'graves réduits, gate plus actif, queues plus courtes', noise: 'feedback, mix et modulation poussés' };

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const fmtVal = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
function toValue(ctl, frac) {
  const min = Number.isFinite(ctl.min) ? ctl.min : 0, max = Number.isFinite(ctl.max) ? ctl.max : 10;
  const raw = min + clamp(frac, 0.05, 0.95) * (max - min);
  return clamp(max - min <= 12 ? Math.round(raw * 2) / 2 : Math.round(raw), min, max);
}
function lowestMidi(tuning) {
  try { const t = TUNING_LOW[tuning]; return t ?? null; } catch { return null; }
}
// plus basse corde (MIDI) des accordages connus ; hors liste : null (aucune correction)
const TUNING_LOW = { standard: 40, dropD: 38, dStd: 38, 'dropC#': 37, dropC: 36, cStd: 36, dropB: 35, bStd: 35, dropA: 33, dadgad: 38, openD: 38 };

/**
 * recommend({ gear, universe, goal, tuning, useLoop }) → { empty, reason, steps, missing, notes, unclassified, excluded, offUniverse }
 * steps[i] = { gearId, role, roleLabel, on, values, set:[{ controlId, name, value, why }], why, note, alternatives:[gearId], confidence }
 */
export function recommend({ gear = [], universe = 'doom', goal = 'none', tuning = 'standard', useLoop = false } = {}) {
  const prof = PROFILES[universe] || PROFILES.doom;
  const all = (gear || []).filter((g) => !g.deletedAt);
  const inService = all.filter((g) => (g.status || 'EN SERVICE') === 'EN SERVICE');
  const excluded = all.filter((g) => (g.status || 'EN SERVICE') !== 'EN SERVICE' && ['pedal', 'amp', 'cab', 'mic'].includes(g.category)).map((g) => g.id);
  const rig = inService.filter((g) => ['pedal', 'amp', 'cab', 'mic'].includes(g.category));
  if (!rig.length) return { empty: true, reason: 'Aucun matériel EN SERVICE (pédale, ampli, baffle, micro) dans ton inventaire : ajoute-en dans MATÉRIEL pour obtenir une chaîne.', steps: [], missing: [], notes: [], unclassified: [], excluded, offUniverse: [] };

  const byRole = {}; const unclassified = [];
  for (const g of rig) {
    const c = classify(g);
    if (!c.role) { unclassified.push(g.id); continue; }
    (byRole[c.role] ||= []).push({ g, confidence: c.confidence });
  }
  const aff = AFFINITY[universe] || /./;
  const score = (e) => (aff.test(normalize(`${e.g.brand} ${e.g.name}`)) ? 0 : 1) + (e.confidence === 'nom' ? 0 : 0.5);
  for (const r of Object.keys(byRole)) byRole[r].sort((a, b) => score(a) - score(b) || String(a.g.name).localeCompare(String(b.g.name)));

  const dl = DELTAS[goal] || {};
  const low = lowestMidi(tuning);
  const lowAdj = low == null ? 0 : low <= 33 ? -0.15 : low <= 36 ? -0.1 : 0;
  const steps = []; const missing = []; const offUniverse = []; const notes = [];

  const buildStep = (entry, role, p, alts) => {
    const g = entry.g;
    const values = {}; const set = [];
    for (const ctl of g.controls || []) values[ctl.id] = toValue(ctl, 0.5);
    const base = { ...(p?.set || {}) };
    for (const ctl of g.controls || []) {
      const kind = knobKind(ctl.name, role);
      if (!kind) continue;
      let f = base[kind];
      if (f == null && kind === 'level' && role !== 'amp') f = 0.55;
      if (f == null) continue;
      f += (dl[kind] || 0) + (kind === 'bass' ? lowAdj : 0);
      const value = toValue(ctl, f);
      values[ctl.id] = value;
      set.push({ controlId: ctl.id, name: ctl.name, value, why: `${WHY[kind] || kind}${dl[kind] ? ` (${GOAL_NOTE[goal]})` : ''}${kind === 'bass' && lowAdj ? ' (accordage grave : graves réduits)' : ''}` });
    }
    const on = p ? p.need !== 'avoid' && p.on !== false : true;
    return { gearId: g.id, role, roleLabel: ROLES[role], on, values, set, alternatives: alts.map((a) => a.g.id), confidence: entry.confidence, why: '' };
  };

  const pedalRoles = Object.keys(PROFILES.doom).filter((r) => r !== 'tuner');
  const tunerPlaced = byRole.tuner?.[0];
  if (tunerPlaced) { const s = buildStep(tunerPlaced, 'tuner', { need: 'optional', set: {} }, byRole.tuner.slice(1)); s.on = false; s.why = 'Accordeur en tête de chaîne, coupé : il ne sert qu’à accorder (fais-le avant de jouer, il coupe le signal).'; steps.push(s); }
  for (const role of pedalRoles) {
    const p = prof[role]; if (!p) continue;
    const list = byRole[role] || [];
    if (!list.length) { if (p.need === 'essential' || p.need === 'wanted') missing.push({ role, label: ROLES[role], need: p.need, text: missingText(role, universe) }); continue; }
    const max = p.max || 1;
    const chosen = list.slice(0, max);
    chosen.forEach((e, i) => {
      const s = buildStep(e, role, p, list.filter((x) => x !== e));
      s.why = whyStep(role, universe, s.on, p);
      if (!s.on && p.need === 'avoid') { s.why = `Dans ton inventaire mais coupée : ${ROLES[role].toLowerCase()} peu adaptée au ${UNIVERSES[universe].label} (ça brouille le jeu). Allume-la si tu veux autre chose.`; offUniverse.push(s.gearId); }
      steps.push(s);
    });
  }
  // gabarit commun : amp / baffle / micro
  const placeFixed = (role, why) => {
    const list = byRole[role]; if (!list?.length) return;
    const e = list[0];
    const s = buildStep(e, role, { need: 'optional', set: ampSet(role, universe) }, list.slice(1));
    s.why = why; steps.push(s);
  };
  if (!byRole.amp?.length) notes.push('Aucun ampli EN SERVICE dans l’inventaire : les réglages d’ampli ne sont pas proposés (règle l’ampli à l’oreille).');
  placeFixed('amp', `Réglages de départ pour le ${UNIVERSES[universe].label} : le gain de l’ampli reste plus bas que celui des pédales de saturation (elles font le gros du travail), ajuste le volume à la salle.`);
  placeFixed('cab', 'Le baffle n’a pas de réglage : place-le et note la position du micro dans la configuration.');
  placeFixed('mic', 'Prise de son : garde le gain d’entrée assez bas pour ne jamais écrêter.');

  // ordre physique ; boucle d'effets si demandée
  const hasAmp = steps.some((s) => s.role === 'amp');
  const pos = (s) => (useLoop && hasAmp && LOOP_ROLES.includes(s.role) ? ORDER.amp + 0.5 + ORDER[s.role] / 100 : ORDER[s.role]);
  steps.sort((a, b) => pos(a) - pos(b));
  if (useLoop && hasAmp && steps.some((s) => LOOP_ROLES.includes(s.role))) notes.push('Modulation, delay et reverb sont placés après l’ampli (boucle d’effets). Si ton ampli n’en a pas, mets-les entre tes pédales de saturation et l’ampli.');
  const fz = steps.find((s) => s.role === 'fuzz'); const firstBuf = steps.find((s) => ['comp', 'wah', 'boost'].includes(s.role) && ORDER[s.role] < ORDER.fuzz);
  if (fz && firstBuf) notes.push('Un fuzz passif réagit mal derrière une pédale tamponnée : si le son devient étriqué, mets le fuzz en premier.');
  const gateStep = steps.find((s) => s.role === 'gate');
  if (gateStep) notes.push('Le noise gate se place après les gains (il écoute le signal saturé) et avant les effets de temps (pour ne pas couper les queues de delay et reverb).');
  if (lowAdj) notes.push('Accordage grave : les graves des pédales et de l’ampli sont réduits pour éviter la bouillie.');
  if (goal !== 'none' && DELTAS[goal]) notes.push(`Objectif « ${GOALS[goal]} » : ${GOAL_NOTE[goal]}.`);
  if (unclassified.length) notes.push(`${unclassified.length} pédale(s) non classée(s) : précise leur type dans le nom (« fuzz », « delay », « gate »…) pour qu’elles soient prises en compte.`);
  if (!steps.length) return { empty: true, reason: 'Ton matériel n’est pas encore exploitable : précise le type des pédales dans leur nom (fuzz, delay, reverb…) ou ajoute un ampli.', steps: [], missing, notes, unclassified, excluded, offUniverse };
  return { empty: false, reason: '', steps, missing, notes, unclassified, excluded, offUniverse };
}

function ampSet(role, universe) {
  if (role === 'mic') return { gain: 0.35 };
  if (role !== 'amp') return {};
  const t = {
    doom: { gain: 0.35, bass: 0.6, mid: 0.4, treble: 0.45, presence: 0.35, level: 0.5 }, sludge: { gain: 0.4, bass: 0.55, mid: 0.55, treble: 0.5, presence: 0.4, level: 0.5 },
    crust: { gain: 0.45, bass: 0.45, mid: 0.65, treble: 0.55, presence: 0.55, level: 0.5 }, postmetal: { gain: 0.3, bass: 0.5, mid: 0.5, treble: 0.5, presence: 0.5, level: 0.5 },
    industrial: { gain: 0.4, bass: 0.5, mid: 0.6, treble: 0.6, presence: 0.55, level: 0.5 }, experimental: { gain: 0.35, bass: 0.5, mid: 0.5, treble: 0.5, presence: 0.5, level: 0.5 },
  };
  return t[universe] || t.doom;
}
function whyStep(role, universe, on, p) {
  const U2 = UNIVERSES[universe].label;
  const m = {
    fuzz: `Le fuzz fait le mur de son ${U2}.`, dist: `La distorsion porte la saturation principale du ${U2}.`, overdrive: 'Un overdrive à faible gain et fort niveau pousse la distorsion derrière : il resserre l’attaque.',
    boost: 'Un booster pousse la pédale suivante sans changer sa couleur.', gate: 'Coupe le bruit entre les notes sans étouffer les attaques.', comp: 'Compresseur : égalise les attaques, utile surtout sur le son clair.',
    eq: 'Retouche la forme du son après les gains.', mod: 'Mouvement lent pour donner de la largeur.', delay: 'Répétitions pour l’espace, placées après la saturation.',
    reverb: 'Ambiance en fin de chaîne.', pitch: 'Octave / décalage pour épaissir ou déformer.', filter: 'Filtre pour déformer le spectre.', wah: 'Wah : en tête, avant les gains.', looper: 'Looper en fin de chaîne pour enregistrer ce que tu joues.',
  };
  return `${m[role] || ''}${on ? '' : ' Présente mais coupée par défaut pour cet univers : allume-la pour la tester.'}`.trim();
}
function missingText(role, universe) {
  const U2 = UNIVERSES[universe].label;
  const m = {
    fuzz: `Pas de fuzz dans ton inventaire : le ${U2} s’en passe mal ; une distorsion très poussée peut le remplacer en attendant.`,
    dist: `Pas de distorsion : un overdrive poussé ou l’ampli en gain fait le travail, avec moins d’agressivité.`,
    overdrive: 'Pas d’overdrive : un booster ou l’ampli en gain peut jouer ce rôle.',
    gate: 'Pas de noise gate : avec beaucoup de gain, le bruit entre les notes sera audible ; coupe-le avec la main (paume sur les cordes).',
    delay: 'Pas de delay dans ton inventaire : l’espace viendra surtout de la reverb.', reverb: 'Pas de reverb dans ton inventaire : l’ambiance viendra du delay ou de la salle.',
    mod: 'Pas de pédale de modulation (chorus, phaser…).', filter: 'Pas de filtre / enveloppe dans ton inventaire.', pitch: 'Pas de pédale de pitch / octave dans ton inventaire.',
  };
  return m[role] || `Pas de ${ROLES[role].toLowerCase()} dans ton inventaire.`;
}

/** Chaîne au format des configurations (configs.chain) : uniquement des fiches de l'inventaire. */
export function toConfigChain(steps) {
  return steps.map((s) => ({ gearId: s.gearId, on: s.on !== false, values: { ...s.values }, note: s.why || '' }));
}
export function describeProposal(result, { universe, goal, tuning, gearName }) {
  const lines = [`Proposition de l’assistant — ${UNIVERSES[universe]?.label}${goal && goal !== 'none' ? ` · ${GOALS[goal]}` : ''} · accordage ${tuning}`];
  result.steps.forEach((s, i) => lines.push(`${i + 1}. ${s.roleLabel} — ${gearName(s.gearId)}${s.on ? '' : ' (coupée)'}${s.set.length ? ' : ' + s.set.map((x) => `${x.name} ${fmtVal(x.value)}`).join(', ') : ''}`));
  for (const m of result.missing) lines.push(`Manque : ${m.text}`);
  return lines.join('\n');
}
