// Instantanés automatiques : filet de sécurité contre les pertes de données.
// Ils contiennent toutes les métadonnées (riffs, projets, matériel, configurations…) mais pas les fichiers audio,
// qui ne sont jamais supprimés par une restauration d'instantané.
import { DOC_STORES, BLOB_STORE, getAll, putRaw, clearStore, snapshotPut, snapshotList, snapshotGet, snapshotDelete, getMeta, setMeta, uid, notify } from './db.js';

const KEEP = 12;
const AUTO_EVERY_MS = 6 * 3600 * 1000;

async function collect() {
  const data = {};
  for (const s of DOC_STORES) data[s] = await getAll(s, { deleted: true });
  data[BLOB_STORE] = (await getAll(BLOB_STORE, { deleted: true })).map(({ blob, ...m }) => m);
  return data;
}

export async function makeSnapshot(reason = 'manuel') {
  const data = await collect();
  const counts = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length]));
  const snap = { id: uid(), createdAt: Date.now(), reason, counts, json: JSON.stringify(data) };
  await snapshotPut(snap);
  const all = await snapshotList();
  for (const old of all.slice(KEEP)) await snapshotDelete(old.id);
  await setMeta('lastSnapshotAt', snap.createdAt);
  return { id: snap.id, createdAt: snap.createdAt, reason, counts };
}

export async function autoSnapshot() {
  const last = await getMeta('lastSnapshotAt', 0);
  if (Date.now() - last < AUTO_EVERY_MS) return null;
  const counts = Object.values(await collect()).reduce((n, a) => n + a.length, 0);
  if (!counts) return null; // rien à protéger
  return makeSnapshot('automatique');
}

export const listSnapshots = snapshotList;
export const deleteSnapshot = snapshotDelete;

/** Restaure les documents ; les blobs existants sont conservés, seules leurs métadonnées sont réalignées. */
export async function restoreSnapshot(id) {
  const snap = await snapshotGet(id);
  if (!snap) throw new Error('Instantané introuvable.');
  await makeSnapshot('avant restauration');
  const data = JSON.parse(snap.json);
  for (const s of DOC_STORES) {
    await clearStore(s);
    for (const rec of data[s] || []) await putRaw(s, rec);
  }
  const current = new Map((await getAll(BLOB_STORE, { deleted: true })).map((b) => [b.id, b]));
  for (const m of data[BLOB_STORE] || []) {
    const cur = current.get(m.id);
    if (cur) await putRaw(BLOB_STORE, { ...cur, ...m, blob: cur.blob });
  }
  notify({ type: 'restore' });
  return snap.counts;
}
