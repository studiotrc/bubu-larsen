// Filtrage et tri de la bibliothèque de riffs (fonctions pures, testées). Tout se fait en local, sur les fiches déjà chargées.
const DAY = 86400000;

export const SORTS = [
  ['recent', 'Plus récents'],
  ['created', 'Plus anciens d’abord'],
  ['title', 'Titre A → Z'],
  ['bpm', 'Tempo croissant'],
];

export const defaultFilters = () => ({ q: '', space: '', fav: false, tuning: '', tag: '', keyRoot: '', bpmMin: '', bpmMax: '', period: '', hasTab: false, hasAudio: false, project: '', sort: 'recent' });

/** Nombre de filtres actifs (hors tri) : affiché sur le bouton qui replie le panneau. */
export const activeCount = (f) => ['q', 'space', 'tuning', 'tag', 'keyRoot', 'bpmMin', 'bpmMax', 'period', 'project'].filter((k) => f[k] !== '' && f[k] != null).length + (f.fav ? 1 : 0) + (f.hasTab ? 1 : 0) + (f.hasAudio ? 1 : 0);

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Recherche tolérante aux accents, tous les mots doivent être présents (titre, tags, notes, accords, texte de TAB libre). */
export function matchesText(r, q) {
  const words = norm(q).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = norm(`${r.title} ${(r.tags || []).join(' ')} ${r.notes} ${r.chords} ${r.tab}`);
  return words.every((w) => hay.includes(w));
}

export function filterRiffs(riffs, f, { now = Date.now() } = {}) {
  const min = f.bpmMin === '' || f.bpmMin == null ? null : Number(f.bpmMin);
  const max = f.bpmMax === '' || f.bpmMax == null ? null : Number(f.bpmMax);
  const since = f.period ? now - Number(f.period) * DAY : null;
  const tag = norm(f.tag);
  const out = riffs.filter((r) => matchesText(r, f.q)
    && (!f.space || r.space === f.space)
    && (!f.fav || r.favorite)
    && (!f.tuning || r.tuning === f.tuning)
    && (!tag || (r.tags || []).some((t) => norm(t) === tag))
    && (f.keyRoot === '' || f.keyRoot == null || (r.keyRoot != null && r.keyRoot !== '' && Number(r.keyRoot) === Number(f.keyRoot)))
    && (min == null || (r.bpm != null && r.bpm >= min))
    && (max == null || (r.bpm != null && r.bpm <= max))
    && (since == null || (r.updatedAt || 0) >= since)
    && (!f.hasTab || !!r.tabId || !!String(r.tab || '').trim())
    && (!f.hasAudio || (r.takes || []).length > 0)
    && (!f.project || r.projectId === f.project));
  const by = {
    recent: (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0),
    created: (a, b) => (a.createdAt || 0) - (b.createdAt || 0),
    title: (a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'fr', { sensitivity: 'base' }),
    bpm: (a, b) => (a.bpm ?? Infinity) - (b.bpm ?? Infinity),
  }[f.sort] || ((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return out.sort(by);
}

/** Tags existants (uniques sans tenir compte de la casse ni des accents, ordre alphabétique) pour le sélecteur de filtre. */
export function allTags(riffs) {
  // Variantes fusionnées (doom / Doom) ; la forme affichée ne dépend pas de l'ordre de la base :
  // la plus fréquente, à égalité la plus « minuscule », puis l'ordre alphabétique.
  const m = new Map();
  for (const t of riffs.flatMap((r) => r.tags || [])) { const k = norm(t); if (!k) continue; const v = m.get(k) || new Map(); v.set(t, (v.get(t) || 0) + 1); m.set(k, v); }
  const pick = (v) => [...v.entries()].sort((a, b) => b[1] - a[1] || (a[0] === a[0].toLowerCase() ? -1 : 0) - (b[0] === b[0].toLowerCase() ? -1 : 0) || a[0].localeCompare(b[0]))[0][0];
  return [...m.values()].map(pick).sort((a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base' }));
}
