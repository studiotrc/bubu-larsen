// Générateur de riffs de BUBU LARSEN — module PUR (aucun DOM) : produit une vraie tablature (format model.js), jouable et exportable.
// Centré sur MonastR : crust mélodique, sludge, doom, post-metal. Aucun tirage de notes au hasard : chaque riff assemble
// des FIGURES écrites à la main (gestes réels de ces styles) sur une PROGRESSION choisie dans une banque idiomatique.
// Tout part de la corde grave à vide (la tonique) : un accord = une case sur la corde grave, en accord de quinte (fondamentale,
// quinte, octave) — la forme que l'on fait glisser sur le manche. Même graine + mêmes réglages = même riff.
import { createTab, FORMAT, validateTab, mid, TPQ } from './model.js';
import { tuningMidis, tuningById, noteName, mod12 } from '../audio/theory.js';

const BAR = 4 * TPQ, Q = TPQ, E = TPQ / 2, S = TPQ / 4; // mesure 4/4, noire, croche, double croche

export const RIFF_STYLES = [
  { id: 'crust', label: 'CRUST', tempo: [150, 176], hint: 'Crust mélodique : accords en croches ou en trémolo, mélodies trémolo sur les cordes aiguës.',
    palette: [0, 3, 5, 7, 8, 10], banks: [[0, 8, 10, 0], [0, 10, 8, 10], [0, 5, 8, 7], [0, 3, 10, 8], [0, 0, 8, 10], [0, 8, 3, 10]] },
  { id: 'sludge', label: 'SLUDGE', tempo: [64, 80], hint: 'Accords qui tombent, corde à vide étouffée qui gronde entre, demi-ton qui menace.',
    palette: [0, 1, 3, 5, 6], banks: [[0, 0, 0, 3], [0, 0, 0, 5], [0, 3, 0, 1], [0, 5, 0, 6], [0, 0, 3, 1]] },
  { id: 'doom', label: 'DOOM', tempo: [50, 62], hint: 'Accords tenus qui résonnent, vibrato, tirés lents. Peu de notes, beaucoup de poids.',
    palette: [0, 1, 3, 5, 6, 7, 8, 10], banks: [[0, 1, 0, 1], [0, 8, 7, 0], [0, 5, 3, 1], [0, 3, 5, 6], [0, 10, 8, 7]] },
  { id: 'postmetal', label: 'POST-METAL', tempo: [70, 92], hint: 'Arpèges qui laissent sonner les cordes, nappes en trémolo qui montent.',
    palette: [0, 3, 5, 8, 10], banks: [[0, 8, 3, 10], [0, 8, 0, 5], [0, 10, 8, 5], [0, 0, 8, 8], [0, 3, 8, 10]] },
];
export const styleById = (id) => RIFF_STYLES.find((s) => s.id === id) || RIFF_STYLES[0];
// Accordages utiles à ces styles (du plus courant au plus grave).
export const RIFF_TUNINGS = ['standard', 'dropD', 'dStd', 'dropC#', 'dropC', 'cStd', 'dropB', 'bStd', 'dropA'];
const AEOLIAN = [0, 2, 3, 5, 7, 8, 10];

/** PRNG déterministe (mulberry32). */
export function prng(seed) {
  let a = (Number.isFinite(seed) ? seed : 1) >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Plan du riff (tempo, progression, texture), modifiable par l'appelant avant génération. */
export function planRiff({ style = 'crust', bars = 4, seed = 1 } = {}) {
  const st = styleById(style), rnd = prng(seed);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const bank = pick(st.banks);
  const n = Math.max(1, bars | 0);
  const progression = Array.from({ length: n }, (_, i) => (n === 2 ? [bank[0], bank[3]][i] : bank[i % 4]));
  const tempo = Math.round(st.tempo[0] + rnd() * (st.tempo[1] - st.tempo[0]));
  const texture = pick(st.id === 'crust' ? ['croches', 'tremolo', 'melodie'] : st.id === 'sludge' ? ['lourd', 'syncope'] : st.id === 'doom' ? ['tenu', 'tire'] : ['arpege', 'nappe']);
  return { style: st.id, tempo, progression, texture, seed };
}

/** Autres accords possibles pour une mesure : la palette du style, dans un ordre stable, à partir de l'accord actuel. */
export function chordChoices(style, current) {
  const p = styleById(style).palette;
  const i = p.indexOf(current);
  return i < 0 ? p : [...p.slice(i + 1), ...p.slice(0, i + 1)];
}

export function generateRiff({ style = 'crust', tuning = 'standard', bars = 4, seed = 1, tempo = null, progression = null, texture = null, title = '' } = {}) {
  const st = styleById(style);
  const plan = planRiff({ style: st.id, bars, seed });
  const prog = (progression && progression.length ? progression : plan.progression).map((c) => mod12(c | 0));
  const tex = texture || plan.texture;
  const rnd = prng(seed * 7 + 1);
  const tm = tuningMidis(tuning);
  const tonic = tm[0];
  const flat = [1, 3, 5, 8, 10].includes(mod12(tonic)) && mod12(tonic) !== 6;
  const tab = createTab({ title: title || `${noteName(mod12(tonic), flat)} ${st.label}`, tuning: tm, tuningName: tuningById(tuning).label, tempo: tempo || plan.tempo, measures: 0 });
  tab.format = FORMAT;

  // ----- vocabulaire -----
  const fretOf = (s, pitch) => { const f = pitch - tm[s]; return f >= 0 && f <= 15 ? f : null; };
  /** Accord de quinte (fondamentale sur la corde grave, case c) : fondamentale, quinte, octave. */
  const power = (c, ex = {}) => {
    const R = tonic + c, out = [{ s: 0, f: c, ...ex }];
    const f5 = fretOf(1, R + 7); if (f5 != null) out.push({ s: 1, f: f5, ...ex });
    const f8 = fretOf(2, R + 12); if (f8 != null && Math.abs(f8 - c) <= 4) out.push({ s: 2, f: f8, ...ex });
    return out;
  };
  const low = (ex = {}) => [{ s: 0, f: 0, ...ex }];   // corde grave à vide
  /** Une note mélodique (hauteur absolue) jouée sur les cordes 2 à 4, au plus près de la position de la main. */
  const melodic = (pitch, near, ex = {}) => {
    for (const p of [pitch, pitch - 12, pitch + 12]) {   // hors de portée : même note à l'octave
      let best = null;
      for (let s = 2; s < Math.min(tm.length, 5); s++) {
        const f = fretOf(s, p);
        if (f == null || f > 12) continue;
        const d = Math.abs(f - near);
        if (!best || d < best.d) best = { s, f, d };
      }
      if (best) return [{ s: best.s, f: best.f, ...ex }];
    }
    return [];
  };
  /** Degré de la gamme (mineur naturel de la tonique) au-dessus de la fondamentale c : k = 0 fondamentale, 1 seconde, 2 tierce… */
  const scaleAbove = (c, k) => {
    const deg = AEOLIAN.indexOf(c) >= 0 ? AEOLIAN.indexOf(c) : 0;
    const idx = deg + k, oct = Math.floor(idx / 7);
    return AEOLIAN[((idx % 7) + 7) % 7] + 12 * oct;
  };
  /** Note du haut d'un arpège post-metal : de préférence une corde aiguë À VIDE qui sonne avec l'accord (neuvième, quarte, tierce
   *  mineure, septième, dans la gamme) — c'est ce qui fait « résonner » ce style ; sinon la neuvième jouée sur la corde 3. */
  const ringTop = (c) => {
    const R = tonic + c;
    for (let s = tm.length - 1; s >= 3; s--) {
      const i = mod12(tm[s] - R);
      if ([2, 3, 5, 7, 10].includes(i) && AEOLIAN.includes(mod12(tm[s] - tonic))) return [{ s, f: 0 }];
    }
    for (const k of [1, 2]) { const add = mod12(scaleAbove(c, k) - c); if (add >= 2 && add <= 4) { for (let s = 3; s < tm.length; s++) { const f = fretOf(s, R + 12 + add); if (f != null && f <= 12) return [{ s, f }]; const f2 = fretOf(s, R + 24 + add); if (f2 != null && f2 <= 12) return [{ s, f: f2 }]; } } }
    return [];
  };
  const name = (c) => noteName(mod12(tonic + c), flat) + '5';
  const B = (dur, notes, extra = {}) => (notes && notes.length ? { dur, notes, ...extra } : { dur, rest: true, notes: [] });
  const ch = (dur, c, ex = {}, first = false) => B(dur, power(c, ex), first ? { chord: name(c) } : {});

  // ----- figures (une mesure chacune) -----
  const F = {
    // CRUST
    croches: (c, last) => Array.from({ length: 8 }, (_, k) => (last && k >= 6 ? null : ch(E, c, {}, k === 0))).filter(Boolean).concat(last ? [ch(Q, c, { vib: true })] : []),
    tremolo: (c, last) => (last ? [ch(Q * 3, c, { trem: true }, true), ch(Q, c, { vib: true })] : [ch(BAR, c, { trem: true }, true)]),
    melodie: (c, last, m) => {
      const contours = [[4, 3, 2, 1], [2, 3, 4, 2], [7, 6, 4, 2], [4, 2, 3, 0]];
      const ct = contours[(m + Math.floor(rnd() * 2)) % contours.length];
      const notes = ct.map((k) => melodic(tonic + c + scaleAbove(c, k) - c + 12, c + 2, { trem: true }));
      return notes.map((n, k) => B(Q, n, k === 0 ? { chord: name(c) } : {})).map((b, k) => (last && k === 3 ? ch(Q, c, { vib: true }) : b));
    },
    // SLUDGE
    lourd: (c, last) => (last
      ? [ch(Q * 1.5, c, {}, true), B(E, low({ pm: true })), ch(E, c === 0 ? 1 : c - 1), ch(Q * 1.5, c, { vib: true })]
      : [ch(Q * 1.5, c, {}, true), B(E, low({ pm: true })), B(E, low({ pm: true })), ch(E, c), ch(Q, c, { vib: true })]),
    syncope: (c, last) => [B(S, low({ pm: true })), B(S, low({ pm: true })), ch(E + S, c, {}, true), B(S, low({ pm: true })), ch(E, c), B(S, low({ pm: true })), B(S, low({ pm: true })),
      ch(Q + E, last ? (c === 0 ? 1 : c - 1) : c, { vib: true })],
    // DOOM
    tenu: (c, last, m, next) => (last || next == null || next === c ? [ch(BAR, c, { vib: true }, true)] : [ch(Q * 3, c, { vib: true }, true), ch(Q, c)]),
    tire: (c) => {
      // note tirée : septième de l'accord si elle reste dans la gamme, sinon sa quinte, sinon sa quarte
      const iv = [10, 7, 5].find((k) => AEOLIAN.includes(mod12(c + k))) ?? 7;
      const R = tonic + c, b7 = melodic(R + iv, c + 3);
      const bend = b7.length && b7[0].f > 0 ? [{ ...b7[0], bend: { to: 2 }, vib: true }] : [];
      return [ch(Q * 2, c, { vib: true }, true), B(Q * 2, bend.length ? bend : power(c, { vib: true }))];
    },
    // POST-METAL
    arpege: (c, last) => {
      const pc = power(c), top = ringTop(c);
      const seq = [pc[0], pc[1], pc[2], top[0], pc[2], pc[1], pc[2], top[0]].map((n, k) => (n ? [n] : [pc[0]]));
      return seq.map((n, k) => (last && k >= 6 ? null : B(E, n, k === 0 ? { chord: name(c) } : {}))).filter(Boolean).concat(last ? [ch(Q, c, { vib: true })] : []);
    },
    nappe: (c, last) => (last ? [ch(Q * 2, c, { trem: true }, true), ch(Q * 2, c, { vib: true })] : [ch(BAR, c, { trem: true }, true)]),
  };

  const n = prog.length;
  for (let m = 0; m < n; m++) {
    const last = m === n - 1 && n > 1;
    // sur 8 mesures, la seconde moitié change de texture (le riff « monte ») : croches → trémolo, arpège → nappe…
    const lift = n >= 8 && m >= n / 2 ? { croches: 'tremolo', tremolo: 'croches', melodie: 'tremolo', lourd: 'syncope', syncope: 'lourd', tenu: 'tire', tire: 'tenu', arpege: 'nappe', nappe: 'arpege' }[tex] : tex;
    const beats = F[lift](prog[m], last, m, prog[m + 1]);
    const used = beats.reduce((s, b) => s + b.dur, 0);
    if (used !== BAR) throw new Error(`Mesure ${m + 1} : ${used} au lieu de ${BAR}`);
    const measure = { id: mid(), beats };
    if (m === 0) measure.marker = st.label;
    tab.measures.push(measure);
  }
  const bad = validateTab(tab);
  if (bad && bad.length) throw new Error('Tablature générée invalide : ' + bad.map((x) => x.msg).join(' ; '));
  return tab;
}
export { TPQ };
