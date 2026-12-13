// Manche interactif SVG (composant commun : éditeur de TAB, accords, gammes, explorateur harmonique).
// Chaque case de chaque corde est cliquable ; accordage et nombre de cordes libres ; gamme/tonique/intervalles en surcouche ;
// repères posés par l'appelant (notes saisies, doigtés d'un accord, positions alternatives) via setMarks().
import { svg } from '../lib/dom.js';
import { mod12, noteName, INTERVAL_NAMES } from '../audio/theory.js';

const DOTS = [3, 5, 7, 9, 15, 17, 19, 21];
const DOUBLE = [12, 24];
const IVL = ['1', 'b2', '2', 'b3', '3', '4', 'b5', '5', 'b6', '6', 'b7', '7'];
export const intervalLabel = (rootPc, pc) => IVL[mod12(pc - rootPc)];
export { INTERVAL_NAMES };

/**
 * opts : { midis (corde 0 = grave), frets = 17, capo = 0, flat = false,
 *          labels : 'note' | 'interval' | 'fret' | 'none' (étiquettes des notes de la gamme),
 *          pcs : Set de classes de hauteur à afficher en creux, rootPc,
 *          onCell(s, f, event), showAllLabels : false, minWidth }
 * marks : [{ s, f, kind: 'sel'|'note'|'chord'|'alt'|'ghost', label?, finger? }]
 */
export function neck({ midis, frets = 17, capo = 0, flat = false, labels = 'note', pcs = new Set(), rootPc = null, onCell = null, ariaLabel = 'Manche de guitare' } = {}) {
  const nS = midis.length;
  const padL = 40, padR = 12, padT = 22, padB = 34;
  const fretW = 56, strH = nS > 6 ? 32 : 36;
  const W = padL + fretW * frets + padR, H = padT + strH * (nS - 1) + padB;
  const root = svg('svg', { class: 'neck', viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'group', 'aria-label': ariaLabel, style: { minWidth: `${Math.min(W, 560)}px`, maxWidth: 'none' } });
  const x = (f) => (f === 0 ? padL - 22 : padL + f * fretW - fretW / 2);
  const y = (s) => padT + (nS - 1 - s) * strH; // corde grave en bas
  const gStatic = svg('g'), gScale = svg('g'), gMarks = svg('g'), gHit = svg('g');
  root.append(gStatic, gScale, gMarks, gHit);

  // repères de case et lignes
  const midY = padT + ((nS - 1) * strH) / 2;
  for (const f of [...DOTS, ...DOUBLE]) if (f <= frets) {
    if (DOUBLE.includes(f)) gStatic.append(svg('circle', { cx: x(f), cy: midY - strH, r: 4, fill: '#89847B' }), svg('circle', { cx: x(f), cy: midY + strH, r: 4, fill: '#89847B' }));
    else gStatic.append(svg('circle', { cx: x(f), cy: midY, r: 4, fill: '#89847B' }));
  }
  gStatic.append(svg('rect', { x: padL - 4, y: padT - 5, width: 5, height: strH * (nS - 1) + 10, fill: '#E9E5DC' }));
  for (let f = 1; f <= frets; f++) gStatic.append(svg('line', { x1: padL + f * fretW, x2: padL + f * fretW, y1: padT - 5, y2: padT + strH * (nS - 1) + 5, stroke: '#3a3935', 'stroke-width': 2 }));
  for (let s = 0; s < nS; s++) gStatic.append(svg('line', { x1: padL, x2: padL + frets * fretW, y1: y(s), y2: y(s), stroke: '#89847B', 'stroke-width': 1 + (nS - 1 - s) * 0 + (s === 0 ? 2.6 : s === 1 ? 2.1 : s === 2 ? 1.6 : s === 3 ? 1.2 : 1) }));
  if (capo) gStatic.append(svg('rect', { x: padL + capo * fretW - fretW / 2 - 6, y: padT - 9, width: 12, height: strH * (nS - 1) + 18, fill: '#E9E5DC', opacity: 0.85 }));
  for (let f = 0; f <= frets; f++) if (f === 0 || f % 1 === 0) gStatic.append(svg('text', { x: x(f), y: H - 10, 'text-anchor': 'middle', 'font-size': 12, fill: f % 12 === 0 && f ? '#E9E5DC' : '#89847B', 'font-family': 'Anonymous Pro, monospace', 'font-weight': 700 }, String(f)));
  // noms des cordes à vide
  for (let s = 0; s < nS; s++) gStatic.append(svg('text', { x: 6, y: y(s) + 4, 'font-size': 12, fill: '#89847B', 'font-family': 'Anonymous Pro, monospace', 'font-weight': 700 }, noteName(midis[s] + capo, flat)));

  // gamme en creux
  function drawScale() {
    gScale.replaceChildren();
    if (!pcs.size && labels === 'none') return;
    midis.forEach((open, s) => {
      for (let f = 0; f <= frets; f++) {
        const pc = mod12(open + capo + f);
        if (!pcs.has(pc)) continue;
        const isRoot = rootPc != null && pc === mod12(rootPc);
        const cx = x(f), cy = y(s);
        const g = svg('g', { class: isRoot ? 'nk-root' : 'nk-scale' });
        g.append(svg('circle', { cx, cy, r: 11.5, fill: isRoot ? '#E9E5DC' : '#11100F', stroke: '#E9E5DC', 'stroke-width': isRoot ? 1 : 1.5, opacity: isRoot ? 1 : 0.85 }));
        if (labels !== 'none') {
          const t = labels === 'interval' && rootPc != null ? intervalLabel(rootPc, pc) : labels === 'fret' ? String(f) : noteName(pc, flat);
          g.append(svg('text', { x: cx, y: cy + 4, 'text-anchor': 'middle', 'font-size': 12, 'font-weight': 700, 'font-family': 'Anonymous Pro, monospace', fill: isRoot ? '#11100F' : '#E9E5DC' }, t));
        }
        gScale.append(g);
      }
    });
  }
  drawScale();

  // zones cliquables
  if (onCell) {
    for (let s = 0; s < nS; s++) for (let f = 0; f <= frets; f++) {
      const r = svg('rect', { class: 'nk-hit', x: f === 0 ? 2 : padL + (f - 1) * fretW, y: y(s) - strH / 2, width: f === 0 ? padL - 6 : fretW, height: strH, fill: 'transparent', 'data-s': s, 'data-f': f, role: 'button', tabindex: -1, 'aria-label': `${noteName(midis[s] + capo + f, flat)} — corde ${s + 1}, case ${f}`, style: { cursor: 'pointer' } });
      r.addEventListener('click', (e) => onCell(s, f, e));
      gHit.append(r);
    }
  }

  const KIND = { sel: ['#F396C0', '#11100F'], note: ['#E9E5DC', '#11100F'], chord: ['#E9E5DC', '#11100F'], alt: ['#89847B', '#11100F'], ghost: ['none', '#89847B'] };
  root.setMarks = (marks = []) => {
    gMarks.replaceChildren();
    for (const m of marks) {
      const [fill, ink] = KIND[m.kind || 'note'];
      const cx = x(m.f), cy = y(m.s);
      const g = svg('g', { class: `nk-mark nk-${m.kind || 'note'}`, 'data-s': m.s, 'data-f': m.f, style: { pointerEvents: 'none' } });
      g.append(svg('circle', { cx, cy, r: 13.5, fill, stroke: m.kind === 'ghost' ? '#89847B' : '#11100F', 'stroke-width': m.kind === 'ghost' ? 1.5 : 2.5, 'stroke-dasharray': m.kind === 'ghost' ? '3 2' : null }));
      const txt = m.finger != null ? String(m.finger) : m.label ?? '';
      if (txt) g.append(svg('text', { x: cx, y: cy + 4.5, 'text-anchor': 'middle', 'font-size': 13, 'font-weight': 700, 'font-family': 'Anonymous Pro, monospace', fill: ink }, txt));
      gMarks.append(g);
    }
  };
  root.setScale = (next = {}) => { if ('pcs' in next) pcs = next.pcs; if ('rootPc' in next) rootPc = next.rootPc; if ('labels' in next) labels = next.labels; drawScale(); };
  root.cellX = x; root.frets = frets;
  return root;
}
