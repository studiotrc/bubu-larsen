// Accueil : derniers projets / riffs / expériences, configurations favorites, raccourcis d'enregistrement, espaces.
import { h, fmtDate, fmtDateLong } from '../lib/dom.js';
import * as db from '../lib/db.js';
import { route } from '../router.js';
import { SPACES, recent, untitled, spaceLabel, TYPE_LABEL } from '../lib/models.js';
import { section, ledger, ledgerRow, empty } from '../ui/common.js';
import { seal } from '../ui/seal.js';
import { quickRecord, riffMeta } from './vault.js';
import { backupAgeDays } from '../lib/backup.js';
import { findInterruptedRecordings } from '../audio/recorder.js';

function spaceCard(s, counts) {
  const mono = s.id === 'monastr';
  return h('a', { class: `space space--${s.id}`, href: `#/space/${s.id}` },
    h('div', { class: 'stack', style: { gap: '8px' } },
      h('div', { class: 'kicker' }, 'ESPACE MUSICAL'),
      h('div', { class: 'display space__name' }, s.label),
      h('div', { class: 'space__counts' }, `${counts.riffs} riffs · ${counts.projects} projets · ${counts.configs} configs`)),
    seal({ text: `${s.label} · ${s.tagline.toUpperCase()} · `, center: s.label[0], size: 110 }));
}

async function homeView() {
  const [projects, riffs, experiments, configs] = await Promise.all(['projects', 'riffs', 'experiments', 'configs'].map((s) => db.getAll(s)));
  const total = projects.length + riffs.length + experiments.length + configs.length;
  const alerts = [];
  const orphans = await findInterruptedRecordings();
  if (orphans.length) alerts.push(h('div', { class: 'alert alert--warn' }, h('span', null, 'Un enregistrement interrompu a été retrouvé. Ouvre le riff concerné ou la page Sauvegardes pour le récupérer.'), h('a', { class: 'btn btn--sm', href: '#/data' }, 'VOIR')));
  const age = await backupAgeDays();
  if (total > 0 && age > 14) alerts.push(h('div', { class: 'alert' }, h('span', null, isFinite(age) ? `Dernière sauvegarde il y a ${Math.floor(age)} jours.` : 'Tu n’as encore jamais exporté de sauvegarde.'), h('a', { class: 'btn btn--sm', href: '#/data' }, 'SAUVEGARDER')));

  const counts = (id) => ({ riffs: riffs.filter((r) => r.space === id).length, projects: projects.filter((p) => p.space === id).length, configs: configs.filter((c) => c.space === id).length });
  const favs = configs.filter((c) => c.favorite).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 5);
  const lastP = recent(projects, 4), lastR = recent(riffs, 6), lastE = recent(experiments, 4);

  const node = h('div', null,
    h('header', { class: 'hero' },
      h('div', { class: 'hero__art', 'aria-hidden': 'true' }, h('img', { src: 'assets/ui/hero-lab.svg', alt: '' })),
      h('div', null,
        h('h1', { class: 'hero__logo' }, h('img', { src: 'assets/brand/bubu-logo.png', alt: 'BUBU LARSEN', width: 1000, height: 620 })),
        h('div', { class: 'hero__meta' }, h('div', { class: 'row' }, h('span', { class: 'kicker' }, fmtDateLong()), h('span', { class: 'kicker' }, '· STUDIO TRC'))))),
    h('div', { class: 'quick', role: 'group', 'aria-label': 'Raccourcis d’enregistrement' },
      h('button', { class: 'btn btn--solid btn--rec', type: 'button', onclick: () => quickRecord(null) }, 'REC IDÉE', h('small', null, 'riff libre')),
      h('button', { class: 'btn btn--rec', type: 'button', onclick: () => quickRecord('monastr') }, 'REC MONASTR', h('small', null, 'crust / doom')),
      h('button', { class: 'btn btn--rec', type: 'button', onclick: () => quickRecord('plastmassa') }, 'REC PLASTMASSA', h('small', null, 'raw / noise'))),
    alerts.length ? h('div', { class: 'stack', style: { marginTop: '24px' } }, alerts) : '',
    h('div', { class: 'mods mods--lead' },
      [['vault', '01', 'Riff Vault', 'Riffs · tablatures · enregistrements', '#/vault'], ['lab', '02', 'Riff Lab', 'Noise Generator · riffs · effets · analyse', '#/lab'], ['archive', '03', 'Tone Archive', 'Matériel · pedalboards · réglages', '#/archive']]
        .map(([k, n, t, d, href]) => h('a', { class: `mod mod--${k}`, href }, h('div', { class: 'mod__art' }, h('img', { src: `assets/ui/hero-${k}.svg`, alt: '', loading: 'lazy' })), h('div', { class: 'mod__body' }, h('span', { class: 'mod__n' }, `${n} —`), h('span', { class: 'display mod__t' }, t), h('span', { class: 'mod__d' }, d))))),
    section('ESPACES', h('div', { class: 'spaces' }, Object.values(SPACES).map((s) => spaceCard(s, counts(s.id))))),
    h('div', { class: 'cols2' },
      section('DERNIERS RIFFS', lastR.length ? ledger(lastR.map((r) => ledgerRow({ href: `#/vault/riff/${r.id}`, title: untitled(r), star: r.favorite, meta: riffMeta(r) }))) : empty('AUCUN RIFF', 'Appuie sur REC IDÉE pour capturer le premier.')),
      section('DERNIERS PROJETS', lastP.length ? ledger(lastP.map((p) => ledgerRow({ href: `#/vault/project/${p.id}`, title: untitled(p), meta: [p.space ? spaceLabel(p.space) : null, p.status].filter(Boolean).join(' · ') }))) : empty('AUCUN PROJET', 'Un projet regroupe des riffs : EP, split, démo.', h('a', { class: 'btn btn--sm', href: '#/vault' }, 'ALLER À LA BIBLIOTHÈQUE')))),
    h('div', { class: 'cols2' },
      section('DERNIÈRES EXPÉRIENCES', lastE.length ? ledger(lastE.map((e) => ledgerRow({ href: `#/lab/x/${e.id}`, title: untitled(e), meta: `${TYPE_LABEL[e.type] || e.type} · ${fmtDate(e.updatedAt)}` }))) : empty('JOURNAL VIDE', 'Explore une gamme, compare deux prises.', h('a', { class: 'btn btn--sm', href: '#/lab' }, 'OUVRIR LE LAB'))),
      section('CONFIGURATIONS FAVORITES', favs.length ? ledger(favs.map((c) => ledgerRow({ href: `#/archive/config/${c.id}`, title: untitled(c), star: true, meta: c.space ? spaceLabel(c.space) : `${c.chain?.length || 0} maillons` }))) : empty('AUCUN FAVORI', 'Marque tes meilleurs sons d’une étoile pour les retrouver ici.', h('a', { class: 'btn btn--sm', href: '#/archive/configs' }, 'VOIR LES CONFIGURATIONS')))));
  return { node, title: 'Accueil' };
}

export function registerHome() { route('/', () => 'home', homeView); }
