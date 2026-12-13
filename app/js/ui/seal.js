// Sceaux et estampilles dessinés à l'exécution (texte sur cercle). Filtre « rough » défini dans index.html.
import { svg } from '../lib/dom.js';

let n = 0;

/** Sceau circulaire : texte courbe + chiffre central. Renvoie un <svg>. */
export function seal({ text = 'STUDIO TRC · BUBU LARSEN ·', center = '', size = 120, rings = true, centerSize } = {}) {
  const id = `sealpath-${++n}`;
  const r = 41;
  const s = svg('svg', { class: 'seal', viewBox: '0 0 100 100', width: size, height: size, role: 'img', 'aria-label': text.replace(/·/g, '').trim() });
  s.append(svg('defs', null, svg('path', { id, d: `M50,50 m-${r},0 a${r},${r} 0 1,1 ${r * 2},0 a${r},${r} 0 1,1 -${r * 2},0` })));
  if (rings) {
    s.append(
      svg('circle', { cx: 50, cy: 50, r: 48, fill: 'none', stroke: 'currentColor', 'stroke-width': 2.6 }),
      svg('circle', { cx: 50, cy: 50, r: 30, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.2 }),
    );
  }
  const t = svg('text', { 'font-size': 11.5, 'text-anchor': 'middle' }, svg('textPath', { href: `#${id}`, startOffset: '50%', textLength: (2 * Math.PI * r * 0.97).toFixed(1), lengthAdjust: 'spacing' }, text));
  s.append(t);
  if (center) s.append(svg('text', { class: 'num', x: 50, y: 50, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': centerSize || (String(center).length > 2 ? 22 : 34) }, center));
  return s;
}

/** Petit emblème de lame / sceau décoratif sans texte (pour les en-têtes). */
export function dagger(size = 28) {
  return svg('svg', { viewBox: '0 0 24 64', width: size * 0.375, height: size, fill: 'currentColor', 'aria-hidden': 'true' },
    svg('path', { d: 'M9 0h6l1 40-4 24-4-24z' }), svg('path', { d: 'M0 38h24v3H0z' }));
}
