// Modèles de données, constantes et fabriques. Les valeurs par défaut sont pensées pour le crust/doom/sludge.
import { save, getAll, get, trash, untrash, getBlobRec } from './db.js';

export const SPACES = {
  monastr: { id: 'monastr', label: 'MONASTR', tagline: 'Crust / Doom' },
  plastmassa: { id: 'plastmassa', label: 'PLASTMASSA', tagline: 'Raw / Noise' },
};
export const spaceLabel = (id) => SPACES[id]?.label || '—';

export const STATUSES = ['IDÉE', 'EN COURS', 'ENREGISTRÉ', 'ABANDONNÉ'];

export const GEAR_CATEGORIES = [
  { id: 'guitar', label: 'GUITARE / BASSE' },
  { id: 'amp', label: 'AMPLI' },
  { id: 'cab', label: 'BAFFLE' },
  { id: 'pedal', label: 'PÉDALE' },
  { id: 'mic', label: 'MICRO / INTERFACE' },
  { id: 'other', label: 'AUTRE' },
];
export const catLabel = (id) => GEAR_CATEGORIES.find((c) => c.id === id)?.label || 'AUTRE';

/** Réglages proposés à la création d'un matériel (modifiables ensuite). */
export const DEFAULT_CONTROLS = {
  amp: ['Gain', 'Basses', 'Médiums', 'Aigus', 'Présence', 'Volume'],
  pedal: ['Level', 'Tone', 'Drive'],
  cab: [],
  guitar: ['Volume', 'Tone'],
  mic: ['Gain'],
  other: [],
};

export const KNOB_MAX = 10;

export function newControls(category) {
  return (DEFAULT_CONTROLS[category] || []).map((name, i) => ({ id: `c${i + 1}`, name, min: 0, max: KNOB_MAX }));
}

export const emptyRiff = (over = {}) => ({
  title: '', projectId: null, space: null, tuning: 'standard', bpm: null, keyRoot: null, keyScale: 'minor',
  tags: [], chords: '', tab: '', tabId: null, notes: '', takes: [], photos: [], favorite: false, ...over,
});
export const emptyProject = (over = {}) => ({ title: '', space: null, status: 'IDÉE', tags: [], bpm: null, notes: '', ...over });
export const emptySong = (over = {}) => ({ title: '', space: null, tempo: 120, tags: [], notes: '', sections: [], versions: [], ...over });
export const emptyExperiment = (over = {}) => ({ title: '', type: 'harmonic', space: null, riffId: null, payload: {}, notes: '', takes: [], favorite: false, ...over });
export const emptyGear = (over = {}) => ({ name: '', brand: '', category: 'pedal', status: 'EN SERVICE', notes: '', controls: newControls(over.category || 'pedal'), photoId: null, defaultTuning: null, ...over });
export const emptyConfig = (over = {}) => ({ name: '', space: null, tags: [], guitarId: null, tuning: 'standard', pickup: '', chain: [], notes: '', refTakes: [], favorite: false, ...over });

export const emptyBoard = (over = {}) => ({ name: '', photoId: null, markers: [], order: [], notes: '', ...over });

export const TYPE_LABEL = { harmonic: 'HARMONIE', ab: 'A/B', analysis: 'ANALYSE', sound: 'SON', noise: 'NOISE', forensics: 'FORENSICS' };

export function untitled(rec, fallback = 'SANS TITRE') { return (rec.title || rec.name || '').trim() || fallback; }

export const recent = (arr, n = 5, field = 'updatedAt') => [...arr].sort((a, b) => (b[field] || 0) - (a[field] || 0)).slice(0, n);

/** Corbeille avec cascade douce : un riff supprimé emporte ses prises (restaurables ensemble). */
export async function trashRiff(id) {
  const r = await get('riffs', id);
  if (!r) return;
  await trash('riffs', id);
  for (const t of [...(r.takes || []), ...(r.photos || [])]) { const b = await getBlobRec(t); if (b && !b.deletedAt) await trash('blobs', t); }
  if (r.tabId) { const tr = await get('tabs', r.tabId); if (tr && !tr.deletedAt) await trash('tabs', r.tabId); }
}

/** Inverse de trashRiff : le riff revient AVEC ses prises (lues dans la fiche actuelle, jamais dans une copie périmée). */
export async function restoreRiff(id) {
  const r = await get('riffs', id);
  if (!r) return null;
  if (r.deletedAt) await untrash('riffs', id);
  for (const t of [...(r.takes || []), ...(r.photos || [])]) { const b = await getBlobRec(t); if (b?.deletedAt) await untrash('blobs', t); }
  if (r.tabId) { const tr = await get('tabs', r.tabId); if (tr?.deletedAt) await untrash('tabs', r.tabId); }
  return id;
}

export async function listByRecent(store, n = 5) { return recent(await getAll(store), n); }

/** Parse "a, b, c" -> ['a','b','c'] (sans doublons, majuscules conservées). */
export const parseTags = (s) => [...new Set(String(s || '').split(/[,;]+/).map((t) => t.trim()).filter(Boolean))];
export { save };
