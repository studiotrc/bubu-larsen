// Rendu SVG d'une mesure de tablature (identité VAULT : fond uni #111, cordes 1 px #89847B, chiffres gras mono sur pastille sombre,
// annotations de technique « à l'encre », rythme sous la portée). Rendu pur : aucun état, aucune écoute d'événements.
import { svg } from '../lib/dom.js';
import { describeDur, effectiveTimeSig } from '../tab/model.js';

export const LH = 26;          // écart entre cordes (cible tactile)
export const TOP = 44;         // zone d'annotations au-dessus de la portée
export const BOT = 54;         // zone de rythme sous la portée
export const PADL = 14, PADR = 8;
const INK = '#E9E5DC', ASH = '#89847B', BG = '#11100F', PANEL = '#1B1A18', ROSE = '#F396C0';
const MONO = 'Anonymous Pro, ui-monospace, monospace';

export const beatW = (b) => Math.max(34, Math.round((b.dur / 48) * 58));

export function measureLayout(tab, mi) {
  const m = tab.measures[mi];
  const xs = [];
  let x = PADL + (m.repeatStart ? 14 : 0);
  for (const b of m.beats) { const w = beatW(b); xs.push({ x, w, cx: x + w / 2 - 2 }); x += w; }
  const nS = tab.tuning.length;
  return { xs, width: x + PADR + (m.repeatEnd ? 14 : 0), height: TOP + LH * (nS - 1) + BOT, nS };
}
export const stringY = (nS, s) => TOP + (nS - 1 - s) * LH;

/** Symbole(s) de technique affiché(s) au-dessus de la colonne (ordre stable). */
export function techText(b) {
  const out = [];
  const seen = (t) => { if (!out.includes(t)) out.push(t); };
  for (const n of b.notes) {
    if (n.link === 'h') seen('h'); if (n.link === 'p') seen('p');
    if (n.slide === 'to') seen('/'); else if (n.slide === 'in') seen('/in'); else if (n.slide === 'out-up') seen('out↗'); else if (n.slide === 'out-down') seen('out↘');
    if (n.bend) seen(`b${bendLabel(n.bend.to)}${n.bend.release != null ? `r${bendLabel(n.bend.release)}` : ''}`);
    if (n.vib) seen('~'); if (n.trem) seen('tr'); if (n.tap) seen('T'); if (n.tie) seen('liée');
    if (n.harm === 'nat') seen('NH'); else if (n.harm) seen('AH');
  }
  if (b.barre) out.push(`B${b.barre.fret}`);
  return out.join(' ');
}
const bendLabel = (semis) => (semis === 0 ? '0' : semis === 1 ? '½' : semis === 2 ? '1' : semis === 3 ? '1½' : semis === 4 ? '2' : String(semis / 2));
export const noteLabel = (n) => {
  let t = n.mute ? 'x' : String(n.f);
  if (n.harm) t = `<${t}>`;
  if (n.ghost) t = `(${t})`;
  return t;
};

/** view : { cur: {mi,bi,s}|null, selected: bool, playBi: number|null } → élément <svg class="tm"> */
export function renderMeasure(tab, mi, view = {}) {
  const m = tab.measures[mi];
  const L = measureLayout(tab, mi);
  const { nS } = L;
  const y = (s) => stringY(nS, s);
  const staffBottom = y(0);
  const root = svg('svg', { class: `tm${view.selected ? ' is-sel' : ''}`, width: L.width, height: L.height, viewBox: `0 0 ${L.width} ${L.height}`, 'data-mi': mi, role: 'img',
    'aria-label': `Mesure ${mi + 1}` });
  // en-tête de mesure : numéro (cliquable = sélection)
  const hdr = svg('g', { class: 'tm-head' });
  hdr.append(svg('rect', { x: 0, y: 0, width: 30, height: 16, fill: view.selected ? INK : 'transparent', stroke: view.selected ? INK : ASH, 'stroke-width': 1 }));
  hdr.append(svg('text', { x: 15, y: 12, 'text-anchor': 'middle', 'font-size': 12, 'font-family': MONO, 'font-weight': 700, fill: view.selected ? BG : ASH }, String(mi + 1)));
  root.append(hdr);
  const marker = m.marker || (tab.sections || []).find((s) => s.from === mi)?.name;
  if (marker) {
    const w = Math.min(L.width - 40, 10 + marker.length * 8.5);
    root.append(svg('rect', { x: 34, y: 0, width: w, height: 16, fill: INK }), svg('text', { x: 39, y: 12, 'font-size': 12, 'font-family': MONO, 'font-weight': 700, fill: BG, 'letter-spacing': '0.08em' }, marker.toUpperCase()));
  }
  if (m.tempo) root.append(svg('text', { x: L.width - 6, y: 12, 'text-anchor': 'end', 'font-size': 12, 'font-family': MONO, fill: ASH }, `♩=${m.tempo}`));
  if (m.timeSig) root.append(svg('text', { x: PADL, y: 30, 'font-size': 12, 'font-family': MONO, fill: ASH }, `${m.timeSig[0]}/${m.timeSig[1]}`));
  if (m.ending) { root.append(svg('path', { d: `M4 ${TOP - 8} V${TOP - 22} H${L.width - 6}`, stroke: INK, 'stroke-width': 1, fill: 'none' }), svg('text', { x: 8, y: TOP - 11, 'font-size': 12, 'font-family': MONO, 'font-weight': 700, fill: INK }, `${m.ending}.`)); }

  // fond de colonne du curseur
  if (view.cur && view.cur.mi === mi) {
    const c = L.xs[view.cur.bi];
    if (c) root.append(svg('rect', { class: 'tm-col', x: c.x, y: TOP - 12, width: c.w, height: L.height - TOP + 4, fill: PANEL }));
  }
  // cordes + barres
  for (let s = 0; s < nS; s++) root.append(svg('line', { x1: 0, x2: L.width, y1: y(s), y2: y(s), stroke: ASH, 'stroke-width': 1 }));
  const bar = (x, thick) => root.append(svg('line', { x1: x, x2: x, y1: y(nS - 1), y2: staffBottom, stroke: thick ? INK : ASH, 'stroke-width': thick ? 3 : 1 }));
  bar(0.5, !!m.repeatStart); bar(L.width - 0.5, !!m.repeatEnd);
  const dots = (x) => { const my = (y(nS - 1) + staffBottom) / 2; root.append(svg('circle', { cx: x, cy: my - 7, r: 2.2, fill: INK }), svg('circle', { cx: x, cy: my + 7, r: 2.2, fill: INK })); };
  if (m.repeatStart) { bar(6.5, false); dots(11); }
  if (m.repeatEnd) { bar(L.width - 6.5, false); dots(L.width - 11); if (m.repeatEnd >= 2) root.append(svg('text', { x: L.width - 12, y: TOP - 14, 'text-anchor': 'end', 'font-size': 13, 'font-family': MONO, 'font-weight': 700, fill: INK }, `x${m.repeatEnd}`)); }

  // beats
  const stems = [];
  let tickAcc = 0;
  m.beats.forEach((b, bi) => {
    const c = L.xs[bi];
    const g = svg('g', { class: 'tb', 'data-bi': bi });
    if (b.chord) g.append(svg('text', { x: c.cx, y: 28, 'text-anchor': 'middle', 'font-size': 17, 'font-family': 'Anton, Impact, sans-serif', fill: INK }, b.chord));
    const tt = techText(b);
    if (tt) g.append(svg('text', { class: 'tb-tech', x: c.cx, y: TOP - 9, 'text-anchor': 'middle', 'font-size': 13, 'font-style': 'italic', 'font-family': MONO, fill: INK }, tt));
    if (!b.rest) for (const n of b.notes) {
      const lab = noteLabel(n);
      const w = Math.max(18, lab.length * 9 + 6);
      const ng = svg('g', { class: `tn${n.pm ? ' is-pm' : ''}`, 'data-s': n.s });
      ng.append(svg('rect', { class: 'tn-bg', x: c.cx - w / 2, y: y(n.s) - 9, width: w, height: 18, fill: BG }));
      ng.append(svg('text', { class: 'tn-t', x: c.cx, y: y(n.s) + 5.5, 'text-anchor': 'middle', 'font-size': 17, 'font-weight': 700, 'font-family': MONO, fill: INK }, lab));
      g.append(ng);
    }
    // curseur de cellule
    if (view.cur && view.cur.mi === mi && view.cur.bi === bi) g.append(svg('rect', { class: 'tb-cur', x: c.x + 2, y: y(view.cur.s) - LH / 2 + 1, width: c.w - 4, height: LH - 2, fill: 'none', stroke: '#FFFFFF', 'stroke-width': 1.5 }));
    root.append(g);
    stems.push({ cx: c.cx, b, bi, quarter: Math.floor(tickAcc / 48) });
    tickAcc += b.dur;
  });
  // palm mute : trait pointillé sur les temps consécutifs
  let run = null;
  m.beats.forEach((b, bi) => {
    const on = !b.rest && b.notes.some((n) => n.pm);
    if (on && !run) run = bi;
    if (run != null && (!on || bi === m.beats.length - 1)) {
      const last = on ? bi : bi - 1;
      const x1 = L.xs[run].cx - 8, x2 = L.xs[last].cx + 8;
      root.append(svg('text', { x: x1, y: TOP - 24, 'font-size': 12, 'font-family': MONO, 'font-weight': 700, fill: INK }, 'P.M.'), svg('line', { x1: x1 + 34, x2, y1: TOP - 28, y2: TOP - 28, stroke: INK, 'stroke-width': 1, 'stroke-dasharray': '3 3' }));
      run = null;
    }
  });
  // rythme sous la portée : hampes, barres, silences
  const base = staffBottom + 14, stemLen = 22;
  for (const st of stems) {
    const d = describeDur(st.b.dur);
    if (st.b.rest) { root.append(svg('rect', { x: st.cx - 4, y: base + 3, width: 8, height: 8, fill: 'none', stroke: ASH, 'stroke-width': 1.2 })); st.beams = 0; continue; }
    root.append(svg('line', { x1: st.cx, x2: st.cx, y1: base, y2: base + stemLen, stroke: INK, 'stroke-width': 1.5 }));
    st.beams = !d ? 0 : d.base === 'e' ? 1 : d.base === 's' ? 2 : d.base === 't' ? 3 : 0;
    if (d && (d.base === 'w' || d.base === 'h')) root.append(svg('circle', { cx: st.cx, cy: base + stemLen + 4, r: 3.2, fill: BG, stroke: INK, 'stroke-width': 1.3 }));
    if (d?.dots) root.append(svg('circle', { cx: st.cx + 6, cy: base + stemLen - 1, r: 1.6, fill: INK }));
    if (d?.tuplet) root.append(svg('text', { x: st.cx, y: base + stemLen + 13, 'text-anchor': 'middle', 'font-size': 11, 'font-family': MONO, fill: ASH }, '3'));
  }
  stems.forEach((a, i) => {
    if (!a.beams) return;
    const nx = stems[i + 1], pv = stems[i - 1];
    for (let k = 0; k < a.beams; k++) {
      const yy = base + stemLen - k * 4;
      if (nx && !nx.b.rest && nx.beams > k && nx.quarter === a.quarter) root.append(svg('line', { x1: a.cx, x2: nx.cx, y1: yy, y2: yy, stroke: INK, 'stroke-width': 2.4 }));
      else if (!(pv && !pv.b.rest && pv.beams > k && pv.quarter === a.quarter)) root.append(svg('line', { x1: a.cx, x2: a.cx + 6, y1: yy, y2: yy - 4, stroke: INK, 'stroke-width': 1.6 }));
    }
  });
  // zones de capture (une colonne par temps)
  const hit = svg('g', { class: 'tm-hit' });
  L.xs.forEach((c, bi) => hit.append(svg('rect', { x: c.x, y: TOP - 14, width: c.w, height: L.height - TOP + 14, fill: 'transparent', 'data-bi': bi })));
  root.append(hit);
  return root;
}

/** Position (bi, s) d'après un point (x, y) de l'élément <svg class="tm"> ; région : 'head' | 'staff' | 'rhythm'. */
export function hitTest(tab, mi, px, py) {
  const L = measureLayout(tab, mi);
  if (py < TOP - 14) return { region: 'head' };
  let bi = L.xs.findIndex((c) => px >= c.x && px < c.x + c.w);
  if (bi < 0) bi = px < L.xs[0].x ? 0 : L.xs.length - 1;
  const s = Math.max(0, Math.min(L.nS - 1, L.nS - 1 - Math.round((py - TOP) / LH)));
  return { region: py > stringY(L.nS, 0) + LH / 2 ? 'rhythm' : 'staff', bi, s };
}
export { ROSE, effectiveTimeSig };
