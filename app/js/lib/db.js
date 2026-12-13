// Stockage local-first (IndexedDB). Aucune dépendance, aucun serveur.
//
// Chaque enregistrement porte les champs nécessaires à une synchro Mac <-> Android ultérieure :
//   id (uuid), createdAt, updatedAt, rev (compteur), deviceId, deletedAt (tombstone).
// La suppression est toujours « douce » (corbeille) tant que l'utilisateur ne purge pas.

export const DB_NAME = 'underground-studio';
export const DB_VERSION = 2; // v2 : tablatures, morceaux, pedalboards, presets, notes d'effets
export const DOC_STORES = ['projects', 'riffs', 'experiments', 'gear', 'configs', 'tabs', 'songs', 'boards', 'presets', 'fxnotes'];
export const BLOB_STORE = 'blobs';
export const SYNC_STORES = [...DOC_STORES, BLOB_STORE];

let dbPromise = null;
let deviceIdCache = null;
const listeners = new Set();

export function uid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

export function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      // Migration incrémentale : on ne crée que ce qui manque, les données existantes ne sont jamais touchées.
      const db = req.result;
      for (const s of [...DOC_STORES, BLOB_STORE]) {
        if (db.objectStoreNames.contains(s)) continue;
        const os = db.createObjectStore(s, { keyPath: 'id' });
        os.createIndex('updatedAt', 'updatedAt');
      }
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('snapshots')) db.createObjectStore('snapshots', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('rec_chunks')) db.createObjectStore('rec_chunks', { keyPath: ['session', 'seq'] });
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Base de données bloquée par un autre onglet.'));
  });
  return dbPromise;
}

const wrap = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

async function run(stores, mode, fn) {
  const db = await open();
  const names = Array.isArray(stores) ? stores : [stores];
  return new Promise((resolve, reject) => {
    const t = db.transaction(names, mode);
    let out;
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Transaction annulée'));
    Promise.resolve(fn(...names.map((n) => t.objectStore(n))))
      .then((v) => { out = v; })
      .catch((e) => { try { t.abort(); } catch { /* déjà terminée */ } reject(e); });
  });
}

function emit(evt) {
  queueMicrotask(() => listeners.forEach((fn) => { try { fn(evt); } catch (e) { console.error(e); } }));
}
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

// ---------- meta ----------
export async function getMeta(key, fallback = null) {
  const r = await run('meta', 'readonly', (s) => wrap(s.get(key)));
  return r ? r.value : fallback;
}
export async function setMeta(key, value) {
  await run('meta', 'readwrite', (s) => wrap(s.put({ key, value })));
}
export async function getDeviceId() {
  if (deviceIdCache) return deviceIdCache;
  let id = await getMeta('deviceId');
  if (!id) { id = 'dev-' + uid().slice(0, 8); await setMeta('deviceId', id); }
  deviceIdCache = id;
  return id;
}

// ---------- documents ----------
export async function get(store, id) {
  return (await run(store, 'readonly', (s) => wrap(s.get(id)))) || null;
}
export async function getAll(store, { deleted = false } = {}) {
  const all = await run(store, 'readonly', (s) => wrap(s.getAll()));
  return deleted === 'only' ? all.filter((r) => r.deletedAt) : deleted ? all : all.filter((r) => !r.deletedAt);
}
export async function save(store, rec, { silent = false } = {}) {
  const now = Date.now();
  const out = { ...rec };
  if (!out.id) { out.id = uid(); out.createdAt = now; }
  out.createdAt ||= now;
  out.updatedAt = now;
  out.rev = (out.rev || 0) + 1;
  out.deviceId = await getDeviceId();
  await run(store, 'readwrite', (s) => wrap(s.put(out)));
  if (!silent) emit({ type: 'save', store, id: out.id });
  return out;
}
/**
 * Lecture-modification-écriture ATOMIQUE (une seule transaction IndexedDB) : deux modifications simultanées de la
 * même fiche (autosave + ajout d'une prise, par exemple) ne peuvent pas s'écraser. `changes` peut être une fonction
 * (fiche courante) => modifications, pour des mises à jour dépendantes de l'état (ajouter à un tableau).
 */
export async function patch(store, id, changes) {
  const deviceId = await getDeviceId(); // hors transaction : une transaction IndexedDB ne survit pas à un await externe
  const out = await run(store, 'readwrite', async (s) => {
    const cur = await wrap(s.get(id));
    if (!cur) throw new Error(`Introuvable : ${store}/${id}`);
    const delta = typeof changes === 'function' ? changes(cur) : changes;
    const next = { ...cur, ...delta, updatedAt: Date.now(), rev: (cur.rev || 0) + 1, deviceId };
    await wrap(s.put(next));
    return next;
  });
  emit({ type: 'save', store, id });
  return out;
}
export async function trash(store, id) { return patch(store, id, { deletedAt: Date.now() }); }
export async function untrash(store, id) {
  const cur = await get(store, id);
  if (!cur) return null;
  const { deletedAt, ...rest } = cur;
  return save(store, rest);
}
export async function purge(store, id) {
  await run(store, 'readwrite', (s) => wrap(s.delete(id)));
  emit({ type: 'purge', store, id });
}
export async function clearStore(store) {
  await run(store, 'readwrite', (s) => wrap(s.clear()));
  emit({ type: 'clear', store });
}
/** Écriture brute (import / restauration) : conserve updatedAt, rev et deviceId d'origine. */
export async function putRaw(store, rec) {
  await run(store, 'readwrite', (s) => wrap(s.put(rec)));
}
export function notify(evt = { type: 'bulk' }) { emit(evt); }

// ---------- blobs (audio, images) ----------
export async function saveBlob({ blob, kind = 'audio', name = '', duration = null, peaks = null, meta = {} }) {
  return save(BLOB_STORE, { blob, kind, name, mime: blob.type, size: blob.size, duration, peaks, ...meta });
}
export const getBlobRec = (id) => get(BLOB_STORE, id);
export async function getBlobMetaAll({ deleted = false } = {}) {
  // Les Blob IndexedDB sont des références paresseuses : getAll reste léger.
  return getAll(BLOB_STORE, { deleted });
}

// ---------- tampons d'enregistrement (récupération après crash) ----------
export async function putChunk(session, seq, blob) {
  await run('rec_chunks', 'readwrite', (s) => wrap(s.put({ session, seq, blob, at: Date.now() })));
}
export async function getChunkSessions() {
  const all = await run('rec_chunks', 'readonly', (s) => wrap(s.getAll()));
  const map = new Map();
  for (const c of all) {
    const e = map.get(c.session) || { session: c.session, chunks: [], at: 0 };
    e.chunks.push(c);
    e.at = Math.max(e.at, c.at);
    map.set(c.session, e);
  }
  return [...map.values()].map((e) => ({ ...e, chunks: e.chunks.sort((a, b) => a.seq - b.seq) }));
}
export async function deleteChunkSession(session) {
  await run('rec_chunks', 'readwrite', async (s) => {
    const keys = await wrap(s.getAllKeys());
    for (const k of keys) if (k[0] === session) await wrap(s.delete(k));
  });
}

// ---------- instantanés (métadonnées uniquement, sans les fichiers audio) ----------
export async function snapshotPut(snap) { await run('snapshots', 'readwrite', (s) => wrap(s.put(snap))); }
export async function snapshotList() {
  const all = await run('snapshots', 'readonly', (s) => wrap(s.getAll()));
  return all.map(({ json, ...m }) => ({ ...m, bytes: json ? json.length : 0 })).sort((a, b) => b.createdAt - a.createdAt);
}
export async function snapshotGet(id) { return (await run('snapshots', 'readonly', (s) => wrap(s.get(id)))) || null; }
export async function snapshotDelete(id) { await run('snapshots', 'readwrite', (s) => wrap(s.delete(id))); }

// ---------- utilitaires ----------
export async function counts() {
  const out = {};
  for (const s of SYNC_STORES) out[s] = (await getAll(s)).length;
  return out;
}
export async function closeAndDelete() {
  const db = await open();
  db.close();
  dbPromise = null;
  deviceIdCache = null;
  await new Promise((res, rej) => { const r = indexedDB.deleteDatabase(DB_NAME); r.onsuccess = res; r.onerror = () => rej(r.error); r.onblocked = res; });
}
