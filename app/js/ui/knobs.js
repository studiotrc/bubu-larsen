// Potentiomètre de matériel : cadran SVG gravé, 0..10, 7 h → 5 h. Accessible au clavier et au tactile.
import { svg, h } from '../lib/dom.js';

const A0 = 135, A1 = 405; // degrés : 7h → 5h (sens horaire)
const pol = (cx, cy, r, deg) => [cx + r * Math.cos((deg * Math.PI) / 180), cy + r * Math.sin((deg * Math.PI) / 180)];

export function knob({ label, value = 5, min = 0, max = 10, step = 0.5, size = 92, onChange, readonly = false } = {}) {
  let v = Math.min(max, Math.max(min, value));
  const S = 100, cx = 50, cy = 50;
  const root = svg('svg', { class: 'knob', viewBox: '0 0 100 114', width: size, height: Math.round(size * 1.14), role: 'slider', tabindex: readonly ? -1 : 0, 'aria-label': label, 'aria-valuemin': min, 'aria-valuemax': max, 'aria-valuenow': v, style: { touchAction: 'none', cursor: readonly ? 'default' : 'ns-resize', overflow: 'visible' } });
  const ticks = svg('g');
  for (let i = 0; i <= 10; i++) {
    const a = A0 + ((A1 - A0) * i) / 10;
    const [x1, y1] = pol(cx, cy, 40, a), [x2, y2] = pol(cx, cy, i % 5 === 0 ? 48 : 44, a);
    ticks.append(svg('line', { x1, y1, x2, y2, stroke: '#E9E5DC', 'stroke-width': i % 5 === 0 ? 2.4 : 1.4 }));
  }
  const body = svg('circle', { cx, cy, r: 33, fill: '#24221F', stroke: '#E9E5DC', 'stroke-width': 3 });
  const hatch = svg('g', { stroke: '#89847B', 'stroke-width': 1 });
  for (let i = -3; i <= 3; i++) hatch.append(svg('line', { x1: 24, y1: cy + i * 8 + 4, x2: 76, y2: cy + i * 8 - 4, 'clip-path': 'circle(32px at 50px 50px)' }));
  const needle = svg('line', { x1: cx, y1: cy, x2: cx, y2: cy - 31, stroke: '#E9E5DC', 'stroke-width': 5, 'stroke-linecap': 'butt' });
  const val = svg('text', { x: cx, y: 110, 'text-anchor': 'middle', 'font-size': 15, 'font-weight': 700, 'font-family': 'Anonymous Pro, monospace', fill: '#E9E5DC' });
  root.append(ticks, body, hatch, needle, val);

  const draw = () => {
    const a = A0 + ((A1 - A0) * (v - min)) / (max - min);
    needle.setAttribute('transform', `rotate(${a + 90} ${cx} ${cy})`);
    val.textContent = String(v % 1 ? v.toFixed(1) : v);
    root.setAttribute('aria-valuenow', v);
  };
  const set = (nv, fire = true) => {
    nv = Math.round(Math.min(max, Math.max(min, nv)) / step) * step;
    if (nv === v) return;
    v = nv; draw(); if (fire) onChange?.(v);
  };
  draw();
  if (readonly) return root;

  let startY = 0, startV = 0;
  root.addEventListener('pointerdown', (e) => { root.setPointerCapture(e.pointerId); startY = e.clientY; startV = v; });
  root.addEventListener('pointermove', (e) => { if (!root.hasPointerCapture(e.pointerId)) return; set(startV + ((startY - e.clientY) / 120) * (max - min)); });
  root.addEventListener('wheel', (e) => { e.preventDefault(); set(v + (e.deltaY < 0 ? step : -step)); }, { passive: false });
  root.addEventListener('keydown', (e) => {
    const d = { ArrowUp: step, ArrowRight: step, ArrowDown: -step, ArrowLeft: -step, PageUp: 1, PageDown: -1 }[e.key];
    if (d) { e.preventDefault(); set(v + d); }
    if (e.key === 'Home') set(min); if (e.key === 'End') set(max);
  });
  root.set = (nv) => set(nv, false);
  return root;
}

/** Rangée de potentiomètres pour une liste de réglages. values = { [controlId]: number } */
export function knobRow(controls, values, { onChange, readonly = false, size = 84 } = {}) {
  return h('div', { class: 'knobrow', style: { display: 'flex', flexWrap: 'wrap', gap: '14px 20px' } },
    controls.map((c) => h('div', { style: { display: 'grid', justifyItems: 'center', gap: '2px', width: `${size}px` } },
      knob({ label: c.name, value: values?.[c.id] ?? (c.max - c.min) / 2 + c.min, min: c.min, max: c.max, size, readonly, onChange: (v) => onChange?.(c.id, v) }),
      h('span', { class: 'label', style: { textAlign: 'center', fontSize: '12px', lineHeight: 1.15 } }, c.name))));
}
