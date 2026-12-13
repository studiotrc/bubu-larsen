// Versions d'un riff ou d'un morceau : instantanés conservés DANS la fiche (champ `versions`), jamais supprimés automatiquement.
// Restaurer ne perd rien : l'état courant est d'abord conservé comme version « avant restauration ».
import * as db from './db.js';

const rid = () => 'v' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const RIFF_KEYS = ['title', 'projectId', 'space', 'tuning', 'bpm', 'keyRoot', 'keyScale', 'tags', 'chords', 'tab', 'notes'];
const SONG_KEYS = ['title', 'space', 'tempo', 'tags', 'notes', 'sections'];
const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
const pick = (rec, keys) => Object.fromEntries(keys.map((k) => [k, clone(rec[k])]));

export async function captureState(store, id) {
  const rec = await db.get(store, id);
  if (!rec) throw new Error('Fiche introuvable');
  if (store === 'songs') return { fields: pick(rec, SONG_KEYS) };
  const tab = rec.tabId ? await db.get('tabs', rec.tabId) : null;
  return { fields: pick(rec, RIFF_KEYS), tabData: tab && !tab.deletedAt ? clone(tab.data) : null };
}
export async function saveVersion(store, id, label = '', { auto = false } = {}) {
  const state = await captureState(store, id);
  const v = { id: rid(), label: label || (auto ? 'Sauvegarde automatique' : 'Version'), at: Date.now(), auto, state };
  await db.patch(store, id, (cur) => ({ versions: [...(cur.versions || []), v] }));
  return v;
}
export const listVersions = async (store, id) => [...((await db.get(store, id))?.versions || [])].sort((a, b) => b.at - a.at);
export async function renameVersion(store, id, vid, label) {
  await db.patch(store, id, (cur) => ({ versions: (cur.versions || []).map((v) => (v.id === vid ? { ...v, label } : v)) }));
}
export async function deleteVersion(store, id, vid) {
  await db.patch(store, id, (cur) => ({ versions: (cur.versions || []).filter((v) => v.id !== vid) }));
}
/** Remet la fiche dans l'état d'une version. Les prises, photos et autres versions ne sont jamais touchées. */
export async function restoreVersion(store, id, vid) {
  const cur = await db.get(store, id);
  const v = (cur?.versions || []).find((x) => x.id === vid);
  if (!v) throw new Error('Version introuvable');
  await saveVersion(store, id, `Avant restauration de « ${v.label} »`, { auto: true });
  await db.patch(store, id, clone(v.state.fields));
  if (store === 'riffs' && v.state.tabData) {
    const fresh = await db.get('riffs', id);
    if (fresh.tabId && (await db.get('tabs', fresh.tabId))) await db.patch('tabs', fresh.tabId, { data: clone(v.state.tabData), deletedAt: undefined });
    else { const rec = await db.save('tabs', { riffId: id, title: v.state.tabData.title, data: clone(v.state.tabData) }); await db.patch('riffs', id, { tabId: rec.id }); }
  }
  return v;
}
/** État « actuel » d'une fiche sous la même forme qu'une version, pour comparer. */
export async function currentAsVersion(store, id) { return { id: 'current', label: 'ACTUEL', at: Date.now(), state: await captureState(store, id) }; }
