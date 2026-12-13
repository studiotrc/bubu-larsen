// Sauvegardes : export / import, instantanés, corbeille, récupération d'enregistrements ; le diagnostic reste dans un panneau replié.
import { h, fmtDate, fmtTime, fmtBytes, fmtDur } from '../lib/dom.js';
import * as db from '../lib/db.js';
import { route } from '../router.js';
import { exportBackup, importBackup, inspectBackup } from '../lib/backup.js';
import { makeSnapshot, listSnapshots, restoreSnapshot, deleteSnapshot } from '../lib/snapshots.js';
import { saveFile, pickFile, storageEstimate, requestPersistence, isTauri, isStandalone } from '../lib/platform.js';
import { section, ledger, ledgerRow, empty, toast, confirmBox, modal } from '../ui/common.js';
import { findInterruptedRecordings, discardInterrupted } from '../audio/recorder.js';
import { storeTake } from '../ui/takes.js';
import { untitled, restoreRiff } from '../lib/models.js';
import { refresh } from '../router.js';
import { BUILD } from '../build-info.js';

const TRASH_STORES = [['riffs', 'Riff'], ['projects', 'Projet'], ['experiments', 'Expérience'], ['gear', 'Matériel'], ['configs', 'Configuration'], ['blobs', 'Fichier'], ['tabs', 'Tablature'], ['songs', 'Morceau'], ['boards', 'Pedalboard'], ['presets', 'Preset']];

async function dataView() {
  const counts = await db.counts();
  const est = await storageEstimate();
  const persist = navigator.storage?.persisted ? await navigator.storage.persisted() : false;
  const lastBackup = await db.getMeta('lastBackupAt', 0);
  const snaps = await listSnapshots();
  const orphans = await findInterruptedRecordings();

  const trash = [];
  for (const [store, label] of TRASH_STORES) for (const r of await db.getAll(store, { deleted: 'only' })) trash.push({ store, label, r });
  trash.sort((a, b) => b.r.deletedAt - a.r.deletedAt);

  const doExport = async () => {
    try {
      const { blob, filename, manifest } = await exportBackup();
      const res = await saveFile(blob, filename);
      if (res.saved) toast(`Sauvegarde exportée : ${filename} (${fmtBytes(blob.size)}, ${Object.values(manifest.counts).reduce((a, b) => a + b, 0)} éléments).`);
      refresh();
    } catch (e) { toast(`Export impossible : ${e.message}`, { error: true }); }
  };
  const doImport = async () => {
    const f = await pickFile('.zip,application/zip'); if (!f) return;
    let info;
    try { info = await inspectBackup(f); } catch (e) { toast(e.message, { error: true }); return; }
    const m = info.manifest;
    let mode = 'merge';
    const modeSel = h('select', { 'aria-label': 'Mode d’import' }, h('option', { value: 'merge' }, 'FUSIONNER — garde le plus récent pour chaque élément'), h('option', { value: 'replace' }, 'REMPLACER — efface les données actuelles'));
    modeSel.onchange = () => { mode = modeSel.value; };
    modal({
      title: 'IMPORTER UNE SAUVEGARDE',
      body: h('div', { class: 'stack' },
        h('dl', { class: 'kv' }, h('dt', null, 'Exportée le'), h('dd', null, `${fmtDate(m.exportedAt)} ${fmtTime(m.exportedAt)}`), h('dt', null, 'Contenu'), h('dd', null, Object.entries(m.counts).map(([k, v]) => `${v} ${k}`).join(' · '))),
        modeSel, h('p', { class: 'note' }, 'Un instantané de sécurité est créé avant l’import : tu pourras revenir en arrière.')),
      actions: [{ id: 'cancel', label: 'ANNULER' }, { id: 'ok', label: 'IMPORTER', primary: true, run: async () => {
        try {
          const rep = await importBackup(f, { mode });
          toast(`Import terminé : ${rep.added} ajoutés, ${rep.updated} mis à jour, ${rep.kept} déjà à jour.`);
          refresh();
        } catch (e) { toast(`Import impossible : ${e.message}`, { error: true }); }
      } }],
    });
  };

  const stat = (n, l) => h('div', { class: 'stat' }, h('b', null, String(n)), h('span', null, l));
  const node = h('div', { class: 'stack', style: { gap: '8px' } },
    h('header', { class: 'pagehead' }, h('div', { class: 'pagehead__title' }, h('div', null, h('h1', { class: 'display h1' }, 'Sauvegardes'), h('p', { class: 'kicker', style: { marginTop: '12px' } }, 'Exporter · restaurer · corbeille'))), h('div')),
    h('div', { class: 'stats' }, stat(counts.riffs, 'riffs'), stat(counts.projects, 'projets'), stat(counts.experiments, 'expériences'), stat(counts.gear, 'matériels'), stat(counts.configs, 'configs')),

    section('SAUVEGARDE', h('div', { class: 'stack' },
      h('p', null, 'Une sauvegarde est un seul fichier ZIP : tes riffs, tablatures, projets et tes enregistrements d’origine.'),
      h('p', { class: 'muted' }, lastBackup ? `Dernier export : ${fmtDate(lastBackup)} ${fmtTime(lastBackup)}.` : 'Aucun export effectué pour l’instant.'),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn btn--solid', type: 'button', onclick: doExport }, 'EXPORTER UNE SAUVEGARDE'), h('button', { class: 'btn', type: 'button', onclick: doImport }, 'IMPORTER UNE SAUVEGARDE')),
      h('p', { class: 'muted', style: { fontSize: '15px' } }, 'Pour passer du Mac au téléphone (ou l’inverse) : exporte ici, copie le fichier sur l’autre appareil, importe-le en mode FUSION.'))),

    orphans.length ? section('ENREGISTREMENTS INTERROMPUS', h('div', { class: 'stack' }, orphans.map((o) => h('div', { class: 'alert alert--warn' }, h('span', null, `${fmtDate(o.at)} ${fmtTime(o.at)} — ${fmtBytes(o.blob.size)}`),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { await storeTake(o.blob, { name: `Récupéré ${fmtDate(o.at)} ${fmtTime(o.at)}`, meta: { source: 'récupération' } }); await discardInterrupted(o.session); toast('Récupéré : la prise est dans la liste des fichiers (importable dans le LAB).'); refresh(); } }, 'RÉCUPÉRER'),
        h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { await discardInterrupted(o.session); refresh(); } }, 'ÉCARTER')))))) : '',

    section('INSTANTANÉS', h('div', { class: 'stack' },
      h('p', { class: 'muted' }, 'Copies de sécurité automatiques (toutes les 6 h, avant chaque import et avant chaque restauration). Elles contiennent les données, pas les fichiers audio, qui ne sont jamais supprimés par une restauration.'),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { await makeSnapshot('manuel'); toast('Instantané créé.'); refresh(); } }, 'CRÉER UN INSTANTANÉ')),
      snaps.length ? ledger(snaps.map((s) => h('div', { class: 'ledger__row' },
        h('span', { class: 'ledger__title' }, `${fmtDate(s.createdAt)} ${fmtTime(s.createdAt)}`), h('span', { class: 'ledger__lead' }),
        h('span', { class: 'ledger__meta' }, `${s.reason} · ${s.counts.riffs} riffs · ${fmtBytes(s.bytes)}`),
        h('button', { class: 'btn btn--sm', type: 'button', style: { marginLeft: '10px' }, onclick: async () => { if (!(await confirmBox({ title: 'RESTAURER L’INSTANTANÉ', message: `Revenir à l’état du ${fmtDate(s.createdAt)} ${fmtTime(s.createdAt)} ? Un nouvel instantané de l’état actuel est créé avant.`, confirmLabel: 'RESTAURER' }))) return; await restoreSnapshot(s.id); toast('Instantané restauré.'); refresh(); } }, 'RESTAURER'),
        h('button', { class: 'btn btn--sm btn--icon', type: 'button', 'aria-label': 'Supprimer l’instantané', style: { marginLeft: '6px' }, onclick: async () => { await deleteSnapshot(s.id); refresh(); } }, '✕'))))
        : empty('AUCUN INSTANTANÉ', 'Le premier est créé automatiquement dès que tu as des données.'))),

    section(`CORBEILLE (${trash.length})`, trash.length ? h('div', { class: 'stack' }, ledger(trash.map(({ store, label, r }) => h('div', { class: 'ledger__row' },
      h('span', { class: 'ledger__title' }, untitled(r, r.kind === 'image' ? 'IMAGE' : 'SANS TITRE')), h('span', { class: 'ledger__lead' }), h('span', { class: 'ledger__meta' }, `${label} · supprimé le ${fmtDate(r.deletedAt)}`),
      h('button', { class: 'btn btn--sm', type: 'button', style: { marginLeft: '10px' }, onclick: async () => { if (store === 'riffs') await restoreRiff(r.id); else await db.untrash(store, r.id); toast(store === 'riffs' && r.takes?.length ? 'Riff restauré avec ses prises.' : 'Élément restauré.'); refresh(); } }, 'RESTAURER'),
      h('button', { class: 'btn btn--sm', type: 'button', style: { marginLeft: '6px' }, onclick: async () => { if (!(await confirmBox({ title: 'SUPPRIMER DÉFINITIVEMENT', message: 'Cette action est irréversible.', confirmLabel: 'SUPPRIMER' }))) return; await db.purge(store, r.id); refresh(); } }, 'PURGER')))),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { if (!(await confirmBox({ title: 'VIDER LA CORBEILLE', message: `Supprimer définitivement ${trash.length} élément(s) ?`, confirmLabel: 'VIDER' }))) return; for (const { store, r } of trash) await db.purge(store, r.id); refresh(); } }, 'VIDER LA CORBEILLE')))
      : empty('CORBEILLE VIDE', 'Les éléments supprimés restent ici jusqu’à ce que tu les purges.')),

    h('details', { class: 'drawer' }, h('summary', null, 'DIAGNOSTIC'), h('div', { class: 'stack', style: { padding: '12px 0' } },
      h('dl', { class: 'kv' },
        h('dt', null, 'Espace utilisé'), h('dd', null, est ? `${fmtBytes(est.usage)} sur ~${fmtBytes(est.quota)}` : 'indisponible'),
        h('dt', null, 'Protection'), h('dd', null, persist ? 'Données protégées contre l’effacement automatique.' : 'Non garantie : en cas de manque de place, l’appareil peut effacer des données.'),
        h('dt', null, 'Installation'), h('dd', null, isTauri() ? 'Application Mac' : isStandalone() ? 'Application installée' : 'Navigateur'),
        h('dt', null, 'Appareil'), h('dd', null, await db.getDeviceId()),
        h('dt', null, 'Version'), h('dd', null, BUILD.version)),
      !persist && navigator.storage?.persist ? h('div', { class: 'btn-row' }, h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { const r = await requestPersistence(); toast(r.persisted ? 'Données protégées.' : 'Refusé par l’appareil : installe l’application pour augmenter les chances.', { error: !r.persisted }); refresh(); } }, 'PROTÉGER MES DONNÉES')) : ''))
  );
  return { node, title: 'Sauvegardes' };
}

export function registerData() { route('/data', () => 'data', dataView); }
