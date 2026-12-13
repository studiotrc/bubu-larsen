// Jeu d'icônes sur mesure : trait fin (1.4 px), angles vifs, formes d'oscillateurs, croix expérimentales, schémas de jacks.
// Usage : icon('play') → <svg> (currentColor). Aucune dépendance. Toute icône ajoutée ici doit rester lisible à 18 px.
import { svg } from '../lib/dom.js';

const P = {
  play: 'M7 4.5L19 12L7 19.5Z',
  pause: 'M7 5V19M16 5V19',
  stop: 'M6 6H18V18H6Z',
  rec: 'M12 7A5 5 0 1 0 12.01 7Z',
  loop: 'M4 9H17L14 5M20 15H7L10 19',
  metronome: 'M8 20L10.5 4H13.5L16 20ZM12 17L17 7M9.2 14H14.8',
  plus: 'M12 4V20M4 12H20',
  minus: 'M4 12H20',
  cross: 'M5 5L19 19M19 5L5 19',
  trash: 'M5 7H19M9 7V4H15V7M7 7L8 20H16L17 7M10 11V16M14 11V16',
  copy: 'M8 8H19V19H8ZM5 15V5H15',
  undo: 'M9 5L4 10L9 15M4 10H14A6 6 0 0 1 14 22',
  redo: 'M15 5L20 10L15 15M20 10H10A6 6 0 0 0 10 22',
  arrow: 'M4 12H19M14 6L20 12L14 18',
  arrowDown: 'M12 4V19M6 14L12 20L18 14',
  chevron: 'M8 5L16 12L8 19',
  wave: 'M2 12C4 4 6 4 8 12S12 20 14 12S18 4 20 12L22 12',
  saw: 'M3 18L9 6V18L15 6V18L21 6',
  square: 'M3 17V7H9V17H15V7H21V17',
  noise: 'M3 12L5 8L6 15L8 6L9 17L11 9L12 14L14 5L15 18L17 10L18 15L20 8L21 12',
  knob: 'M12 3A9 9 0 1 0 12.01 3ZM12 12L12 4.5M5 19L7 17M19 19L17 17',
  jack: 'M12 3A9 9 0 1 0 12.01 3ZM12 8A4 4 0 1 0 12.01 8ZM12 11.2V12.8',
  cable: 'M3 16C8 16 8 7 12 7S16 16 21 16',
  bend: 'M5 19C12 19 14 14 14 5M10.5 8.5L14 4.5L17.5 8.5',
  slide: 'M4 18L20 6',
  hammer: 'M4 17C8 7 16 7 20 17',
  mute: 'M6 6L18 18M18 6L6 18',
  ghost: 'M9 5C7 8 7 16 9 19M15 5C17 8 17 16 15 19',
  vib: 'M2 12L5 8L8 16L11 8L14 16L17 8L20 12',
  harm: 'M12 3L21 12L12 21L3 12Z',
  tap: 'M12 4V12M8 12H16M10 12V20M14 12V20',
  pm: 'M4 8H20M4 12H20M12 4V20',
  mic: 'M9 4H15V12A3 3 0 0 1 9 12ZM6 11A6 6 0 0 0 18 11M12 17V21M8 21H16',
  eye: 'M2 12C6 5 18 5 22 12C18 19 6 19 2 12ZM12 9A3 3 0 1 0 12.01 9Z',
  save: 'M5 4H17L20 7V20H5ZM8 4V9H15V4M8 20V13H17V20',
  download: 'M12 3V15M6 10L12 16L18 10M4 20H20',
  upload: 'M12 17V5M6 10L12 4L18 10M4 20H20',
  star: 'M12 3L14.6 9L21 9.5L16 14L17.6 21L12 17.3L6.4 21L8 14L3 9.5L9.4 9Z',
  grid: 'M4 4H20V20H4ZM4 9.3H20M4 14.7H20M9.3 4V20M14.7 4V20',
  link: 'M10 14L14 10M8 12L6 14A3.5 3.5 0 0 0 11 19L13 17M16 12L18 10A3.5 3.5 0 0 0 13 5L11 7',
  scan: 'M4 8V4H8M16 4H20V8M20 16V20H16M8 20H4V16M4 12H20',
  tuner: 'M12 20V12M4 12A8 8 0 0 1 20 12M12 12L16 6',
};

export const ICON_NAMES = Object.keys(P);

export function icon(name, { size = 18, stroke = 1.4, label } = {}) {
  const d = P[name];
  if (!d) throw new Error(`Icône inconnue : ${name}`);
  const el = svg('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': stroke, 'stroke-linecap': 'square', 'stroke-linejoin': 'miter', class: 'icon', ...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': 'true' }) });
  el.append(svg('path', { d }));
  return el;
}
