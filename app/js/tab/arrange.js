// Song Architect — module PUR : assemble un morceau (sections → riffs) en une tablature continue, sans toucher aux riffs sources.
import { createTab, mid, notePitch, tuningLabel, measureCapacity, MAX_FRET } from './model.js';

export const SECTION_KINDS = [
  ['intro', 'INTRO'], ['verse', 'COUPLET'], ['chorus', 'REFRAIN'], ['bridge', 'BRIDGE'], ['solo', 'SOLO'],
  ['break', 'BREAK'], ['interlude', 'INTERLUDE'], ['outro', 'OUTRO'], ['other', 'AUTRE'],
];
export const kindLabel = (k) => SECTION_KINDS.find(([id]) => id === k)?.[1] || 'AUTRE';
const rid = () => 'k' + Math.random().toString(36).slice(2, 9);
export const newSection = (kind = 'verse', over = {}) => ({ id: rid(), kind, name: kindLabel(kind), repeat: 1, tempo: null, note: '', items: [], ...over });
export const newItem = (riffId, over = {}) => ({ id: rid(), riffId, repeat: 1, tempo: null, note: '', ...over });

/** Réordonne un tableau (immutable). */
export function moveIn(arr, from, to) {
  if (from < 0 || from >= arr.length || to < 0 || to >= arr.length || from === to) return arr;
  const a = [...arr]; const [x] = a.splice(from, 1); a.splice(to, 0, x); return a;
}

/** Conserve les hauteurs en changeant l'accordage : même corde si possible, sinon la corde voisine valide. Renvoie le nombre de notes perdues. */
export function retuneTab(tab, midis) {
  let lost = 0;
  const same = tab.tuning.length === midis.length && tab.tuning.every((m, i) => m === midis[i]);
  if (same) return 0;
  for (const m of tab.measures) for (const b of m.beats) {
    const kept = [];
    const used = new Set();
    for (const n of b.notes) {
      const p = tab.tuning[n.s] + (tab.capo || 0) + n.f;
      let best = null;
      const order = [...midis.keys()].sort((x, y) => Math.abs(x - n.s) - Math.abs(y - n.s));
      for (const s of order) { const f = p - midis[s]; if (f >= 0 && f <= MAX_FRET && !used.has(s)) { best = { s, f }; break; } }
      if (!best) { lost++; continue; }
      used.add(best.s); kept.push({ ...n, ...best });
    }
    b.notes = kept.sort((a, c) => a.s - c.s);
    if (!kept.length) { b.rest = true; delete b.barre; }
  }
  tab.tuning = [...midis]; tab.capo = 0; tab.tuningName = tuningLabel(midis);
  return lost;
}

/**
 * Construit la tablature complète d'un morceau.
 * tabsByRiff : Map riffId → tablature (format model.js) ; titles : Map riffId → titre.
 * Renvoie { tab, items, warnings } : items = [{ section, sectionIndex, pass, riffId, title, startBar, bars }] (barres base 0).
 */
export function buildSongTab(song, tabsByRiff, { titles = new Map() } = {}) {
  const warnings = [];
  let tuning = null;
  for (const s of song.sections || []) for (const it of s.items || []) { const t = tabsByRiff.get(it.riffId); if (t) { tuning = tuning || t.tuning; } }
  const out = createTab({ title: song.title || 'Morceau', tuning: tuning || undefined, tempo: song.tempo || 120, measures: 0 });
  const items = [];
  const baseTempo = song.tempo || 120;
  (song.sections || []).forEach((sec, si) => {
    const secRepeat = Math.max(1, sec.repeat | 0 || 1);
    for (let pass = 0; pass < secRepeat; pass++) {
      let firstOfSection = true;
      for (const it of sec.items || []) {
        const src = tabsByRiff.get(it.riffId);
        const title = titles.get(it.riffId) || it.riffId;
        if (!src) { warnings.push(`« ${title} » n’a pas de tablature : ignoré dans « ${sec.name} ».`); continue; }
        const copy = JSON.parse(JSON.stringify(src));
        const lost = retuneTab(copy, out.tuning);
        if (lost) warnings.push(`« ${title} » : ${lost} note(s) hors manche avec l’accordage du morceau.`);
        const rep = Math.max(1, it.repeat | 0 || 1);
        const tempo = it.tempo || sec.tempo || null;
        for (let r = 0; r < rep; r++) {
          const startBar = out.measures.length;
          copy.measures.forEach((m, k) => {
            const c = { ...JSON.parse(JSON.stringify(m)), id: mid() };
            delete c.repeatStart; delete c.repeatEnd; delete c.ending; delete c.marker;
            if (firstOfSection && k === 0) c.marker = secRepeat > 1 ? `${sec.name} (${pass + 1}/${secRepeat})` : sec.name;
            if (k === 0) { const t = tempo || copy.tempo || baseTempo; const prev = out.measures.length ? currentTempo(out) : baseTempo; if (t !== prev || out.measures.length === 0) c.tempo = t; }
            else if (m.tempo) c.tempo = m.tempo;
            if (k === 0 && (it.note || (r === 0 && pass === 0 && sec.note && firstOfSection))) { const t = [pass === 0 && r === 0 && firstOfSection ? sec.note : '', it.note].filter(Boolean).join(' — '); if (t && c.beats[0]) c.beats[0].text = t; }
            out.measures.push(c);
          });
          items.push({ section: sec.name, sectionIndex: si, pass, riffId: it.riffId, title, startBar, bars: copy.measures.length });
          firstOfSection = false;
        }
      }
    }
  });
  if (!out.measures.length) warnings.push('Le morceau ne contient aucune mesure.');
  out.tempo = baseTempo;
  for (const m of out.measures) if (m.tempo && m.tempo === baseTempo && out.measures.indexOf(m) === 0) delete m.tempo;
  return { tab: out, items, warnings };
}
function currentTempo(tab) { for (let i = tab.measures.length - 1; i >= 0; i--) if (tab.measures[i].tempo) return tab.measures[i].tempo; return tab.tempo; }

/** Découpage d'un morceau pour les exports : une tablature par section (une passe). */
export function songSectionTabs(song, tabsByRiff, opts = {}) {
  const out = [];
  (song.sections || []).forEach((sec, i) => {
    const one = { ...song, sections: [{ ...sec, repeat: 1 }] };
    const r = buildSongTab(one, tabsByRiff, opts);
    if (r.tab.measures.length) { r.tab.title = `${song.title || 'Morceau'} — ${sec.name}`; out.push({ index: i, name: sec.name, tab: r.tab, warnings: r.warnings }); }
  });
  return out;
}
export { notePitch, measureCapacity };
