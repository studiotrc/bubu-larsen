// Espaces musicaux (MONASTR, PLASTMASSA) : tout ce qui leur est rattaché, sur une seule page.
import { h } from '../lib/dom.js';
import * as db from '../lib/db.js';
import { route } from '../router.js';
import { SPACES, untitled, TYPE_LABEL } from '../lib/models.js';
import { section, ledger, ledgerRow, empty } from '../ui/common.js';
import { seal } from '../ui/seal.js';
import { quickRecord, riffMeta } from './vault.js';

async function spaceView({ id }) {
  const s = SPACES[id];
  if (!s) return h('div', { class: 'empty' }, h('b', null, 'ESPACE INCONNU'), h('a', { class: 'btn', href: '#/' }, 'Accueil'));
  const [projects, riffs, experiments, configs] = await Promise.all(['projects', 'riffs', 'experiments', 'configs'].map(async (st) => (await db.getAll(st)).filter((r) => r.space === id).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))));
  const node = h('div', null,
    h('header', { class: 'pagehead' },
      h('div', { class: 'pagehead__title' }, seal({ text: `${s.label} · ${s.tagline.toUpperCase()} · `, center: s.label[0], size: 150 }), h('div', null, h('h1', { class: 'display h1' }, s.label), h('p', { class: 'kicker', style: { marginTop: '12px' } }, `${s.tagline} · espace musical`))),
      h('div', null)),
    h('div', { class: 'btn-row' }, h('button', { class: 'btn btn--solid btn--rec', type: 'button', onclick: () => quickRecord(id) }, `ENREGISTRER POUR ${s.label}`)),
    section(`PROJETS (${projects.length})`, projects.length ? ledger(projects.map((p) => ledgerRow({ href: `#/vault/project/${p.id}`, title: untitled(p), meta: p.status }))) : empty('AUCUN PROJET', `Aucun projet rattaché à ${s.label}. Choisis cet espace dans la fiche d’un projet.`)),
    section(`RIFFS (${riffs.length})`, riffs.length ? ledger(riffs.map((r) => ledgerRow({ href: `#/vault/riff/${r.id}`, title: untitled(r), star: r.favorite, meta: riffMeta(r) }))) : empty('AUCUN RIFF', `Aucun riff rattaché à ${s.label}.`)),
    h('div', { class: 'cols2' },
      section(`EXPÉRIENCES (${experiments.length})`, experiments.length ? ledger(experiments.map((e) => ledgerRow({ href: `#/lab/x/${e.id}`, title: untitled(e), meta: TYPE_LABEL[e.type] || e.type }))) : empty('JOURNAL VIDE', 'Aucune expérience.')),
      section(`CONFIGURATIONS (${configs.length})`, configs.length ? ledger(configs.map((c) => ledgerRow({ href: `#/archive/config/${c.id}`, title: untitled(c), star: c.favorite, meta: `${c.chain?.length || 0} maillons` }))) : empty('AUCUNE CONFIG', 'Aucune configuration.'))));
  return { node, title: s.label };
}

export function registerSpace() { route('/space/:id', (p) => `space:${p.id}`, spaceView); }
