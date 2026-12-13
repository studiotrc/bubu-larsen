// Panneau de prises audio : enregistrer (micro / interface), importer un fichier, écouter, analyser, supprimer.
// Utilisé par RIFF VAULT (prises d'un riff), RIFF LAB (expériences) et TONE ARCHIVE (prises de référence).
import { h, fmtDur, fmtDate, fmtTime, fmtBytes } from '../lib/dom.js';
import * as db from '../lib/db.js';
import { startRecording, recordingSupported, listInputs, findInterruptedRecordings, discardInterrupted } from '../audio/recorder.js';
import { decodeToMono, peaksOf, analyze } from '../audio/analysis.js';
import { audioPlayer, stopAllPlayers } from './waveform.js';
import { toast, confirmBox, promptBox, empty } from './common.js';
import { pickFile } from '../lib/platform.js';
import { showAnalysis } from './analysisView.js';

/** Stocke un Blob audio comme prise : calcule durée + enveloppe quand le navigateur sait le décoder. */
export async function storeTake(blob, { name = '', duration = null, meta = {} } = {}) {
  let peaks = null;
  try {
    const dec = await decodeToMono(blob, { maxSeconds: 3600 });
    peaks = peaksOf(dec.data, 600);
    duration = dec.duration;
  } catch { /* format non décodable ici : prise conservée telle quelle */ }
  return db.saveBlob({ blob, kind: 'audio', name, duration, peaks, meta });
}

/**
 * owner: { store, id, field } — le champ (tableau d'ids de blobs) est mis à jour sur l'enregistrement propriétaire.
 * opts.onChange appelé après chaque ajout/retrait.
 */
export function takesPanel({ store, id, field = 'takes', onChange, title = 'PRISES', autoStart = false, onAnalysisApply = null }) {
  const host = h('div', { class: 'stack' });
  let recording = null;
  let timer = 0;

  const getOwner = () => db.get(store, id);
  const addTake = async (blobId) => {
    await db.patch(store, id, (o) => ({ [field]: [...(o[field] || []).filter((t) => t !== blobId), blobId] }));
    onChange?.();
    await draw();
  };
  const removeTake = async (blobId) => {
    await db.patch(store, id, (o) => ({ [field]: (o[field] || []).filter((t) => t !== blobId) }));
    await db.trash('blobs', blobId);
    toast('Prise placée dans la corbeille.', { action: { label: 'ANNULER', run: async () => { await db.untrash('blobs', blobId); await addTake(blobId); } } });
    onChange?.();
    await draw();
  };

  async function startRec(deviceId) {
    try {
      recording = await startRecording({ deviceId });
    } catch (e) {
      toast(e.name === 'NotAllowedError' ? 'Accès au micro refusé. Autorise-le dans les réglages du navigateur ou de l’app.' : e.name === 'NotFoundError' ? 'Aucune entrée audio détectée.' : e.message, { error: true });
      return;
    }
    await draw();
    if (gone()) { mo.disconnect(); stopRec(); } // quitté pendant l'autorisation du micro
  }
  async function stopRec() {
    const r = recording;
    recording = null;
    clearInterval(timer);
    try {
      const out = await r.stop();
      const stamp = `${fmtDate(Date.now())} ${fmtTime(Date.now())}`;
      const rec = await storeTake(out.blob, { name: `Prise ${stamp}`, duration: out.duration, meta: { source: 'enregistrement' } });
      await addTake(rec.id);
      toast('Prise enregistrée.');
    } catch (e) { toast(`Enregistrement impossible : ${e.message}`, { error: true }); await draw(); }
  }
  async function importFile() {
    const f = await pickFile('audio/*,.wav,.mp3,.m4a,.aac,.ogg,.flac,.webm');
    if (!f) return;
    const rec = await storeTake(f, { name: f.name.replace(/\.[^.]+$/, ''), meta: { source: 'import' } });
    await addTake(rec.id);
    toast(`Fichier importé : ${f.name}`);
  }
  const analyseTake = (blobId) => showAnalysis(blobId, { onApply: onAnalysisApply });

  async function draw() {
    const o = await getOwner();
    if (!o) return;
    const ids = o[field] || [];
    const recs = (await Promise.all(ids.map((t) => db.getBlobRec(t)))).filter((r) => r && !r.deletedAt);
    const orphans = await findInterruptedRecordings();
    const inputs = recording ? [] : await listInputs();
    host.replaceChildren();

    if (orphans.length && !recording) {
      host.append(h('div', { class: 'alert alert--warn' },
        h('span', null, `Un enregistrement interrompu a été retrouvé (${fmtDate(orphans[0].at)} ${fmtTime(orphans[0].at)}).`),
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { const rec = await storeTake(orphans[0].blob, { name: `Récupéré ${fmtDate(orphans[0].at)} ${fmtTime(orphans[0].at)}`, meta: { source: 'récupération' } }); await discardInterrupted(orphans[0].session); await addTake(rec.id); toast('Enregistrement récupéré.'); } }, 'RÉCUPÉRER'),
          h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { await discardInterrupted(orphans[0].session); await draw(); } }, 'ÉCARTER'))));
    }

    if (recording) {
      const t = h('div', { class: 'recbar__t' }, '00:00');
      const meter = h('div', { class: 'meter', 'aria-hidden': 'true' }, Array.from({ length: 32 }, () => h('i')));
      const peakLbl = h('span', { class: 'kicker' }, 'NIVEAU');
      const bar = h('div', { class: 'recbar', role: 'status' },
        h('div', null, h('span', { class: 'recbar__dot' }), h('span', { class: 'kicker' }, 'REC')), h('div', { class: 'stack', style: { gap: '6px' } }, meter, peakLbl), h('div', { class: 'btn-row' }, t,
          h('button', { class: 'btn btn--solid', style: { background: '#11100F', color: '#E9E5DC', borderColor: '#11100F' }, type: 'button', onclick: stopRec }, '■ ARRÊTER'),
          h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { const ok = await confirmBox({ title: 'ANNULER LA PRISE', message: 'Jeter cet enregistrement ?', confirmLabel: 'JETER' }); if (ok) { const r = recording; recording = null; clearInterval(timer); await r.cancel(); await draw(); } } }, 'JETER')));
      host.append(bar);
      let maxHold = 0;
      timer = setInterval(() => {
        if (!recording) return;
        t.textContent = fmtDur(recording.elapsed());
        const lv = recording.level();
        maxHold = Math.max(maxHold * 0.97, lv);
        const on = Math.round(Math.min(1, Math.sqrt(lv)) * 32);
        [...meter.children].forEach((el, i) => { el.className = i < on ? (i > 28 ? 'hot' : 'on') : ''; });
        peakLbl.textContent = lv >= 0.98 ? 'SATURATION — baisse le gain d’entrée' : 'NIVEAU';
      }, 60);
    } else {
      let deviceSel = null;
      if (inputs.length > 1) { deviceSel = h('select', { 'aria-label': 'Entrée audio', style: { width: 'auto', maxWidth: '260px' } }, inputs.map((d) => h('option', { value: d.id }, d.label))); }
      host.append(h('div', { class: 'btn-row' },
        h('button', { class: 'btn btn--solid btn--rec', type: 'button', disabled: !recordingSupported(), onclick: () => startRec(deviceSel?.value) }, 'ENREGISTRER'),
        deviceSel || '',
        h('button', { class: 'btn', type: 'button', onclick: importFile }, 'IMPORTER UN FICHIER')));
      if (!recordingSupported()) host.append(h('p', { class: 'note' }, 'L’enregistrement micro n’est pas disponible ici (HTTPS requis sur mobile). L’import de fichiers reste possible.'));
    }

    if (!recs.length && !recording) host.append(empty('AUCUNE PRISE', 'Enregistre une idée au micro ou importe un fichier depuis Logic Pro.'));
    for (const r of recs) {
      host.append(h('div', { class: 'take' },
        h('div', { class: 'take__head' },
          h('div', null, h('div', { class: 'ledger__title', style: { fontSize: '20px' } }, r.name || 'Prise'), h('div', { class: 'muted', style: { fontSize: '15px' } }, `${fmtDate(r.createdAt)} · ${fmtDur(r.duration)} · ${fmtBytes(r.size)}${r.source ? ' · ' + r.source : ''}`)),
          h('div', { class: 'btn-row' },
            h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { const n = await promptBox({ title: 'RENOMMER LA PRISE', label: 'NOM', value: r.name || '', confirmLabel: 'RENOMMER' }); if (n) { await db.patch('blobs', r.id, { name: n }); await draw(); } } }, 'RENOMMER'),
            h('button', { class: 'btn btn--sm', type: 'button', onclick: () => removeTake(r.id) }, 'SUPPRIMER'))),
        audioPlayer(r.id, { onAnalyse: analyseTake })));
    }
  }

  const root = h('section', { class: 'stack', 'aria-label': title }, host);
  // Quitter la page en plein enregistrement : on ne jette jamais la prise, on l'arrête et on la range.
  // `seen` : le panneau est construit avant d'être rattaché à la page. Sans cette garde, la première mutation du document observée
  // pendant ce laps de temps le faisait passer pour « retiré » : l'observateur se coupait et la sortie en plein enregistrement n'arrêtait plus rien.
  let seen = false;
  const gone = () => {
    if (root.isConnected) { seen = true; return false; }
    return seen;
  };
  const mo = new MutationObserver(() => {
    if (!gone()) return;
    mo.disconnect();
    clearInterval(timer);
    stopAllPlayers();
    if (recording) stopRec();
  });
  queueMicrotask(() => mo.observe(document.body, { childList: true, subtree: true }));
  draw().then(() => { if (autoStart && recordingSupported()) startRec(); });
  root.redraw = draw;
  return root;
}
