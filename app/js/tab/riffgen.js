// Générateur de riffs de BUBU LARSEN — module PUR (aucun DOM) : produit une vraie tablature (format model.js), jouable et exportable.
// Même graine + mêmes réglages = même riff. Les styles décrivent un RYTHME (gabarits en ticks) et un choix de notes pris dans la gamme.
import { createTab, FORMAT, validateTab, mid, TPQ } from './model.js';
import { scalePcs, tuningMidis, tuningById, noteName, prefersFlat, mod12 } from '../audio/theory.js';

export const RIFF_STYLES = [
  { id: 'dbeat', label: 'D-BEAT', tempo: 190, hint: 'Croches serrées, accents sur les temps 1 et 3, notes étouffées entre.' },
  { id: 'gallop', label: 'GALOP HARDCORE', tempo: 170, hint: 'Groupes croche–double–double, riff qui pousse.' },
  { id: 'crust', label: 'CRUST', tempo: 160, hint: 'D-beat + saut chromatique et accord lourd en fin de mesure.' },
  { id: 'doom', label: 'DOOM', tempo: 60, hint: 'Accords longs et lourds, glissés et vibrato.' },
  { id: 'sludge', label: 'SLUDGE', tempo: 80, hint: 'Rythmes pointés, syncopes, demi-ton menaçant.' },
  { id: 'postmetal', label: 'POST-METAL', tempo: 100, hint: 'Arpèges de croches avec cordes à vide qui sonnent.' },
  { id: 'noise', label: 'NOISE / CHROMATIQUE', tempo: 130, hint: 'Marche chromatique, notes fantômes et étouffées.' },
];
export const INTENSITIES = ['sobre', 'normal', 'chargé'];

/** PRNG déterministe (mulberry32). */
export function prng(seed) {
  let a = (Number.isFinite(seed) ? seed : 1) >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Une corde à vide + case = une hauteur. On prend la case la plus basse (≥ 0) qui donne la classe de hauteur voulue.
const fretFor = (open, pc) => mod12(pc - open);
/** Power chord (fondamentale + quinte) sur les cordes `s` et `s+1` ; null si impossible. */
function power(midis, s, rootPc) {
  const f0 = fretFor(midis[s], rootPc);
  let f1 = f0 + 7 - (midis[s + 1] - midis[s]);
  while (f1 < 0) f1 += 12;
  if (f0 > 14 || f1 > 14) return null;
  return [{ s, f: f0 }, { s: s + 1, f: f1 }];
}

export function generateRiff({ style = 'dbeat', root = 4, scale = 'minor', tuning = 'standard', bars = 4, seed = 1, tempo = null, intensity = 'normal', title = '' } = {}) {
  const st = RIFF_STYLES.find((x) => x.id === style) || RIFF_STYLES[0];
  const rnd = prng(seed);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const tm = tuningMidis(tuning);
  const flat = prefersFlat(root, scale);
  const pcs = scalePcs(root, scale);
  const rel = pcs.map((p) => mod12(p - root));
  const has = (i) => rel.includes(i);
  // degrés utilisables, du plus stable au plus tendu
  const stable = [0, 3, 5, 7, 10, 8, 4, 2].filter(has);
  const tense = [1, 6].filter((i) => !has(i)).concat([1, 6].filter(has));
  const lowS = 0; // la corde la plus grave porte le riff
  const rootPcAt = (i) => mod12(root + i);
  const dens = intensity === 'sobre' ? 0.6 : intensity === 'chargé' ? 1.25 : 1;
  const cap = 192;
  const tab = createTab({ title: title || `${noteName(root, flat)} ${st.label}`, tuning: tm, tuningName: tuningById(tuning).label, tempo: tempo || st.tempo, measures: 0 });
  tab.format = FORMAT;

  const note = (s, f, extra = {}) => ({ s, f, ...extra });
  const single = (i, extra) => { const pc = rootPcAt(i); let f = fretFor(tm[lowS], pc); return [note(lowS, f, extra)]; };
  const chord = (i, extra) => (power(tm, lowS, rootPcAt(i)) || single(i)).map((n) => ({ ...n, ...extra }));
  const label = (i) => noteName(rootPcAt(i), flat) + '5';
  const B = (dur, notes, extra = {}) => (notes && notes.length ? { dur, notes, ...extra } : { dur, rest: true, notes: [] });

  const barDbeat = (variation) => {
    const d = 24, out = [];
    const accent2 = pick(stable.filter((i) => i !== 0).length ? stable.filter((i) => i !== 0) : [0]);
    for (let k = 0; k < 8; k++) {
      if (k === 0 || k === 4) out.push(B(d, chord(0), { chord: label(0) }));
      else if (k === 2 || k === 6) out.push(B(d, chord(variation && k === 6 ? accent2 : 0, {}), { chord: variation && k === 6 ? label(accent2) : label(0) }));
      else out.push(B(d, single(0, { pm: true })));
    }
    return out;
  };
  const barGallop = (variation) => {
    const out = [], second = pick(stable);
    for (let g = 0; g < 4; g++) {
      const useAlt = variation && g === 3 && second !== 0;
      const i = useAlt ? second : 0;
      out.push(B(24, useAlt ? chord(i) : single(i, { pm: true }), useAlt ? { chord: label(i) } : {}));
      out.push(B(12, single(i, { pm: true })), B(12, single(i, { pm: true })));
    }
    return out.concat([]);
  };
  const barCrust = (variation) => {
    const out = barDbeat(false);
    if (variation) {
      const t = tense[0] ?? 1;
      out.splice(out.length - 2, 2, B(24, single(t), {}), B(24, chord(pick(stable.filter((i) => i !== 0).length ? stable.filter((i) => i !== 0) : [0])), {}));
      out[out.length - 1].chord = out[out.length - 1].notes.length ? label(0) : undefined; delete out[out.length - 1].chord;
    }
    return out;
  };
  const barDoom = (variation) => {
    const a = 0, b = pick(stable.filter((i) => i !== 0).length ? stable.filter((i) => i !== 0) : [0]);
    const out = [B(96, chord(a, { vib: true }), { chord: label(a) })];
    if (variation) out.push(B(48, chord(b), { chord: label(b) }), B(48, single(a, { slide: 'to' })));
    else out.push(B(96, chord(b, { vib: true }), { chord: label(b) }));
    return out;
  };
  const barSludge = (variation) => {
    const out = [], t = tense[0] ?? 1;
    out.push(B(72, chord(0), { chord: label(0) }), B(24, single(0, { pm: true })));
    if (variation) out.push(B(24, single(t)), B(24, single(0, { pm: true })), B(48, chord(pick(stable)), {}));
    else out.push(B(24, single(0, { pm: true })), B(48, chord(pick(stable))), B(0 + 0, []));
    return out.filter((x) => x.dur > 0);
  };
  const barPost = (variation) => {
    const out = [], seq = [0, pick(stable), pick(stable), 7].map((i) => (has(i) ? i : 0));
    for (let k = 0; k < 8; k++) {
      const i = seq[k % seq.length];
      const s = k % 2 === 0 ? 0 : 1 + (k % 3 === 0 ? 1 : 0);
      const pc = rootPcAt(i);
      const f = fretFor(tm[s], pc);
      out.push(B(24, [note(s, f > 12 ? f - 12 : f)], k === 0 ? { chord: label(0) } : {}));
    }
    if (variation) { const last = out[7]; last.notes = [note(lowS, 0)]; }
    return out;
  };
  const barNoise = (variation) => {
    const out = [];
    let f = fretFor(tm[lowS], root);
    for (let k = 0; k < 8; k++) {
      const step = pick([0, 0, 1, -1, 1, 2]);
      f = Math.max(0, Math.min(12, f + (variation ? step : (k % 2 ? 1 : 0))));
      const kind = rnd();
      const ex = kind < 0.2 * dens ? { mute: true } : kind < 0.35 * dens ? { ghost: true } : { pm: true };
      out.push(B(24, [note(lowS, f, ex)]));
    }
    return out;
  };
  const MAKE = { dbeat: barDbeat, gallop: barGallop, crust: barCrust, doom: barDoom, sludge: barSludge, postmetal: barPost, noise: barNoise };
  const make = MAKE[st.id];

  for (let m = 0; m < Math.max(1, bars | 0); m++) {
    const last = m === bars - 1;
    const variation = m % 2 === 1 || (last && bars > 1) ? rnd() < 0.5 + 0.2 * (dens - 1) + (last ? 0.3 : 0) : false;
    const beats = make(variation);
    let used = beats.reduce((s, b) => s + b.dur, 0);
    if (used < cap) beats.push(B(cap - used, []));
    if (used > cap) throw new Error(`Mesure ${m + 1} trop longue (${used})`);
    const measure = { id: mid(), beats };
    if (m === 0) measure.marker = st.label;
    tab.measures.push(measure);
  }
  const bad = validateTab(tab);
  if (bad && bad.length) throw new Error('Tablature générée invalide : ' + bad.map((x) => x.msg).join(' ; '));
  return tab;
}
export { TPQ };
