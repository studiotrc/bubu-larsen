// Accueil : les trois créateurs du Riff Lab, en grand. En dessous : enregistrer une idée, reprendre le dernier travail.
import { h, fmtDate, fmtDateLong } from '../lib/dom.js';
import * as db from '../lib/db.js';
import { route } from '../router.js';
import { untitled } from '../lib/models.js';
import { quickRecord } from './vault.js';
import { backupAgeDays } from '../lib/backup.js';
import { findInterruptedRecordings } from '../audio/recorder.js';

async function homeView() {
  const [projects, riffs, songs] = await Promise.all(['projects', 'riffs', 'songs'].map(async (st) => (await db.getAll(st)).filter((x) => !x.deletedAt)));
  const total = projects.length + riffs.length + songs.length;
  const alerts = [];
  const orphans = await findInterruptedRecordings();
  if (orphans.length) alerts.push(h('div', { class: 'alert alert--warn' }, h('span', null, 'Un enregistrement interrompu a été retrouvé. Ouvre le riff concerné ou la page Sauvegardes pour le récupérer.'), h('a', { class: 'btn btn--sm', href: '#/data' }, 'VOIR')));
  const age = await backupAgeDays();
  if (total > 0 && age > 14) alerts.push(h('div', { class: 'alert' }, h('span', null, isFinite(age) ? `Dernière sauvegarde il y a ${Math.floor(age)} jours.` : 'Tu n’as encore jamais exporté de sauvegarde.'), h('a', { class: 'btn btn--sm', href: '#/data' }, 'SAUVEGARDER')));

  // Dernier travail, tous types mêlés : on reprend là où on s'est arrêté.
  const last = [
    ...riffs.map((r) => ({ x: r, kind: 'RIFF', href: `#/vault/riff/${r.id}` })),
    ...songs.map((x) => ({ x, kind: 'MORCEAU', href: `#/vault/song/${x.id}` })),
    ...projects.map((p) => ({ x: p, kind: 'PROJET', href: `#/vault/project/${p.id}` })),
  ].sort((a, b) => (b.x.updatedAt || 0) - (a.x.updatedAt || 0))[0];

  const MAKERS = [
    ['riffs', 'vault', '01', 'Riffs', 'Un style, un clic : un riff jouable avec sa tablature.'],
    ['noise', 'lab', '02', 'Son', 'Du bruit à la nappe. JOUER, puis tourne les macros.'],
    ['pedals', 'archive', '03', 'Pédales', 'Un pédalier tiré au sort, à jouer et à retoucher.'],
  ];
  const node = h('div', null,
    h('header', { class: 'hero' },
      h('div', { class: 'hero__art', 'aria-hidden': 'true' }, h('img', { src: 'assets/ui/hero-lab.svg', alt: '' })),
      h('div', null,
        h('h1', { class: 'hero__logo' }, h('img', { src: 'assets/brand/bubu-logo.png', alt: 'BUBU LARSEN', width: 1000, height: 620 })),
        h('div', { class: 'hero__meta' }, h('div', { class: 'row' }, h('span', { class: 'kicker' }, fmtDateLong()), h('span', { class: 'kicker' }, '· STUDIO TRC'))))),
    h('div', { class: 'mods mods--lead mods--makers' }, MAKERS.map(([tab, art, n, t, d]) => h('a', { class: `mod mod--${art}`, href: `#/lab/${tab}` },
      h('div', { class: 'mod__art' }, h('img', { src: `assets/ui/hero-${art}.svg`, alt: '', loading: 'lazy' })),
      h('div', { class: 'mod__body' }, h('span', { class: 'mod__n' }, `${n} — CRÉER`), h('span', { class: 'display mod__t' }, t), h('span', { class: 'mod__d' }, d))))),
    h('div', { class: 'homebar' },
      h('button', { class: 'btn btn--rec', type: 'button', onclick: () => quickRecord(null) }, 'REC IDÉE', h('small', null, 'enregistrer au micro')),
      last ? h('a', { class: 'homebar__resume', href: last.href }, h('span', { class: 'kicker' }, `REPRENDRE · ${last.kind}`), h('b', null, untitled(last.x)), h('span', { class: 'muted' }, fmtDate(last.x.updatedAt))) : ''),
    alerts.length ? h('div', { class: 'stack', style: { marginTop: '24px' } }, alerts) : '');
  return { node, title: 'Accueil' };
}

export function registerHome() { route('/', () => 'home', homeView); }
