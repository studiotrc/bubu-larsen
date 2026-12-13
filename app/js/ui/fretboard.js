// Manche de guitare SVG : notes d'une gamme / d'un accord, tonique pleine, autres notes en creux.
import { svg } from '../lib/dom.js';
import { fretboardPositions, tuningMidis, midiToFreq, noteName, mod12 } from '../audio/theory.js';

const MARKS = [3, 5, 7, 9, 15, 17];
const DOUBLE = [12];

/**
 * opts: { tuning, pcs:Set, rootPc, frets=15, flat=false, labels='note'|'none', highlight:[{string,fret}], onNote(midi,string,fret) }
 */
export function fretboard({ tuning = 'standard', pcs = new Set(), rootPc = null, frets = 15, flat = false, labels = 'note', highlight = [], onNote } = {}) {
  const midis = tuningMidis(tuning);
  const nS = midis.length;
  const padL = 46, padR = 14, padT = 22, padB = 42;
  const fretW = 62, strH = 34;
  const W = padL + fretW * frets + padR, H = padT + strH * (nS - 1) + padB;
  const root = svg('svg', { class: 'fretboard', viewBox: `0 0 ${W} ${H}`, width: '100%', role: 'img', 'aria-label': 'Manche de guitare', style: { minWidth: '560px', height: 'auto', maxHeight: '260px' } });

  const x = (f) => padL + (f === 0 ? -fretW / 2 : f * fretW - fretW / 2);
  const y = (s) => padT + (nS - 1 - s) * strH; // corde grave en bas

  // repères
  for (const f of [...MARKS, ...DOUBLE]) if (f <= frets) {
    const cx = x(f);
    if (DOUBLE.includes(f)) { root.append(svg('circle', { cx, cy: padT + strH * 1.5 - 8, r: 5, fill: '#89847B' }), svg('circle', { cx, cy: padT + strH * (nS - 1) - strH * 1.5 + 8, r: 5, fill: '#89847B' })); }
    else root.append(svg('circle', { cx, cy: padT + ((nS - 1) * strH) / 2, r: 5, fill: '#89847B' }));
  }
  // sillet + frettes
  root.append(svg('rect', { x: padL - 5, y: padT - 4, width: 6, height: strH * (nS - 1) + 8, fill: '#E9E5DC' }));
  for (let f = 1; f <= frets; f++) root.append(svg('line', { x1: padL + f * fretW, x2: padL + f * fretW, y1: padT - 4, y2: padT + strH * (nS - 1) + 4, stroke: '#89847B', 'stroke-width': 2 }));
  // cordes (plus épaisses au grave)
  for (let s = 0; s < nS; s++) root.append(svg('line', { x1: padL, x2: padL + frets * fretW, y1: y(s), y2: y(s), stroke: '#E9E5DC', 'stroke-width': 1 + (nS - 1 - s) * -0.0 + (s === 0 ? 3.2 : s === 1 ? 2.6 : s === 2 ? 2 : s === 3 ? 1.5 : 1.1) }));
  // numéros de cases
  for (const f of [0, 3, 5, 7, 9, 12, 15, 17].filter((f) => f <= frets)) root.append(svg('text', { x: x(f), y: H - 8, 'text-anchor': 'middle', 'font-size': 13, fill: '#E9E5DC', 'font-family': 'Anonymous Pro, monospace', 'font-weight': 700 }, String(f)));

  const hl = new Set(highlight.map((p) => `${p.string}:${p.fret}`));
  for (const p of fretboardPositions(midis, pcs, frets)) {
    const cx = x(p.fret), cy = y(p.string);
    const isRoot = rootPc != null && p.pc === mod12(rootPc);
    const g = svg('g', { class: 'fb-note', tabindex: onNote ? 0 : null, role: onNote ? 'button' : null, 'aria-label': `${noteName(p.pc, flat)} corde ${p.string + 1} case ${p.fret}`, style: { cursor: onNote ? 'pointer' : 'default' } });
    g.append(svg('circle', { cx, cy, r: 13, fill: isRoot ? '#E9E5DC' : '#11100F', stroke: '#E9E5DC', 'stroke-width': hl.has(`${p.string}:${p.fret}`) ? 5 : 2 }));
    if (labels === 'note') g.append(svg('text', { x: cx, y: cy + 5, 'text-anchor': 'middle', 'font-size': 14, 'font-weight': 700, 'font-family': 'Anonymous Pro, monospace', fill: isRoot ? '#11100F' : '#E9E5DC' }, noteName(p.pc, flat)));
    if (onNote) {
      const fire = () => onNote(midis[p.string] + p.fret, p.string, p.fret);
      g.addEventListener('click', fire);
      g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fire(); } });
    }
    root.append(g);
  }
  return root;
}

/** Son court d'une note du manche (Web Audio simple). */
export async function pluckMidi(midi) {
  const { karplusStrong, audioContext, playFloat } = await import('../audio/synth.js');
  const sr = audioContext().sampleRate;
  playFloat(karplusStrong(midiToFreq(midi), sr, 1.6, { t60: 1.4 }), sr);
}
