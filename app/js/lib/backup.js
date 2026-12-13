// Export / import complet : une archive ZIP lisible (JSON + fichiers audio d'origine).
// Format : manifest.json, data/<store>.json, blobs/<id>.<ext>
// Fusion = « le plus récent gagne » par updatedAt (tombstones comprises) → même logique pour une synchro future.
import { DOC_STORES, BLOB_STORE, getAll, getMeta, setMeta, getDeviceId, putRaw, clearStore, get, notify } from './db.js';
import { zipStore, unzip } from './zip.js';
import { makeSnapshot } from './snapshots.js';

export const BACKUP_FORMAT = 'underground-studio-backup';
export const BACKUP_VERSION = 1;

const extFor = (mime = '') => (mime.includes('webm') ? 'webm' : mime.includes('mp4') || mime.includes('aac') ? 'm4a' : mime.includes('ogg') ? 'ogg' : mime.includes('wav') ? 'wav' : mime.includes('mpeg') ? 'mp3' : mime.includes('jpeg') ? 'jpg' : mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'bin');

export async function exportBackup() {
  const entries = [];
  const counts = {};
  for (const s of DOC_STORES) {
    const recs = await getAll(s, { deleted: true });
    counts[s] = recs.length;
    entries.push({ name: `data/${s}.json`, data: JSON.stringify(recs) });
  }
  const blobs = await getAll(BLOB_STORE, { deleted: true });
  counts[BLOB_STORE] = blobs.length;
  const blobMeta = [];
  for (const b of blobs) {
    const { blob, ...m } = b;
    const file = blob ? `blobs/${b.id}.${extFor(b.mime || blob.type)}` : null;
    blobMeta.push({ ...m, file });
    if (blob) entries.push({ name: file, data: blob });
  }
  entries.unshift({ name: `data/${BLOB_STORE}.json`, data: JSON.stringify(blobMeta) });
  const manifest = { format: BACKUP_FORMAT, version: BACKUP_VERSION, app: 'BUBU LARSEN · Studio TRC', exportedAt: Date.now(), deviceId: await getDeviceId(), counts };
  entries.unshift({ name: 'manifest.json', data: JSON.stringify(manifest, null, 2) });
  const blob = await zipStore(entries);
  await setMeta('lastBackupAt', manifest.exportedAt);
  notify({ type: 'backup' });
  const d = new Date(manifest.exportedAt);
  const p = (n) => String(n).padStart(2, '0');
  return { blob, manifest, filename: `bubu-larsen-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.backup.zip` };
}

const readJson = (files, name) => {
  const f = files.find((x) => x.name === name);
  return f ? JSON.parse(new TextDecoder().decode(f.bytes)) : null;
};

/** Lit et valide l'archive sans rien modifier. */
export async function inspectBackup(file) {
  const files = await unzip(file);
  const manifest = readJson(files, 'manifest.json');
  if (!manifest || manifest.format !== BACKUP_FORMAT) throw new Error("Ce ZIP n'est pas une sauvegarde BUBU LARSEN.");
  if (manifest.version > BACKUP_VERSION) throw new Error('Sauvegarde créée par une version plus récente : mets à jour l’application.');
  return { files, manifest };
}

/** mode: 'merge' (par défaut, le plus récent gagne) | 'replace' (instantané automatique avant). */
export async function importBackup(file, { mode = 'merge' } = {}) {
  const { files, manifest } = await inspectBackup(file);
  await makeSnapshot(mode === 'replace' ? 'avant import (remplacement)' : 'avant import (fusion)');

  const report = { mode, added: 0, updated: 0, kept: 0, blobs: 0 };
  const byName = new Map(files.map((f) => [f.name, f.bytes]));

  if (mode === 'replace') for (const s of [...DOC_STORES, BLOB_STORE]) await clearStore(s);

  const upsert = async (store, rec, extra) => {
    const cur = mode === 'replace' ? null : await get(store, rec.id);
    if (!cur) { await putRaw(store, { ...rec, ...extra }); report.added++; return true; }
    if ((rec.updatedAt || 0) > (cur.updatedAt || 0)) { await putRaw(store, { ...rec, ...extra }); report.updated++; return true; }
    report.kept++; return false;
  };

  for (const s of DOC_STORES) {
    for (const rec of readJson(files, `data/${s}.json`) || []) await upsert(s, rec);
  }
  for (const m of readJson(files, `data/${BLOB_STORE}.json`) || []) {
    const { file: fname, ...rec } = m;
    const bytes = fname && byName.get(fname);
    const cur = mode === 'replace' ? null : await get(BLOB_STORE, rec.id);
    const blob = bytes ? new Blob([bytes], { type: rec.mime || '' }) : cur?.blob;
    if (!blob) continue;
    if (await upsert(BLOB_STORE, rec, { blob })) report.blobs++;
  }
  await setMeta('lastImportAt', Date.now());
  notify({ type: 'import' });
  return { ...report, manifest };
}

export async function backupAgeDays() {
  const last = await getMeta('lastBackupAt', 0);
  return last ? (Date.now() - last) / 86400000 : Infinity;
}
