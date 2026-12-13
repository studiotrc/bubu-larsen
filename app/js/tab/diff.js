// Comparaison de versions — module PUR : paramètres, tablatures (mesure par mesure) et structures de morceau.
import { measureCapacity } from './model.js';

const TECH = ['tie', 'link', 'slide', 'bend', 'pm', 'vib', 'trem', 'mute', 'ghost', 'tap', 'harm'];
const noteSig = (n) => `${n.f}${TECH.filter((k) => n[k]).map((k) => `${k}${typeof n[k] === 'object' ? JSON.stringify(n[k]) : n[k] === true ? '' : n[k]}`).join('.')}`;

/** Notes d'une mesure → Map « tick|corde » → signature (position rythmique réelle, indépendante du découpage en beats). */
function measureNotes(m) {
  const map = new Map(); let t = 0;
  for (const b of m?.beats || []) { for (const n of b.notes) map.set(`${t}|${n.s}`, noteSig(n)); t += b.dur; }
  return map;
}
export function diffMeasure(ma, mb) {
  const A = measureNotes(ma), B = measureNotes(mb);
  let added = 0, removed = 0, changed = 0;
  for (const [k, v] of B) { if (!A.has(k)) added++; else if (A.get(k) !== v) changed++; }
  for (const k of A.keys()) if (!B.has(k)) removed++;
  return { added, removed, changed };
}
/** a, b : tablatures (ou null). Renvoie { measures:[{i, status, added, removed, changed}], summary, tuning, tempo } */
export function diffTabs(a, b) {
  const out = { measures: [], tuning: false, tempo: false, summary: { same: 0, changed: 0, added: 0, removed: 0, notesAdded: 0, notesRemoved: 0, notesChanged: 0 } };
  if (!a || !b) { out.missing = !a && !b ? 'both' : !a ? 'a' : 'b'; return out; }
  out.tuning = a.tuning.join() !== b.tuning.join() || (a.capo || 0) !== (b.capo || 0);
  out.tempo = a.tempo !== b.tempo;
  const n = Math.max(a.measures.length, b.measures.length);
  for (let i = 0; i < n; i++) {
    const ma = a.measures[i], mb = b.measures[i];
    let rec;
    if (!ma) { const d = diffMeasure(null, mb); rec = { i, status: 'added', ...d }; out.summary.added++; }
    else if (!mb) { const d = diffMeasure(ma, null); rec = { i, status: 'removed', ...d }; out.summary.removed++; }
    else {
      const d = diffMeasure(ma, mb);
      const meta = (ma.tempo || null) !== (mb.tempo || null) || (ma.marker || '') !== (mb.marker || '') || !!ma.repeatStart !== !!mb.repeatStart || (ma.repeatEnd || 0) !== (mb.repeatEnd || 0);
      const same = !d.added && !d.removed && !d.changed && !meta;
      rec = { i, status: same ? 'same' : 'changed', ...d, meta };
      out.summary[same ? 'same' : 'changed']++;
    }
    out.summary.notesAdded += rec.added; out.summary.notesRemoved += rec.removed; out.summary.notesChanged += rec.changed;
    out.measures.push(rec);
  }
  out.identical = out.summary.changed + out.summary.added + out.summary.removed === 0 && !out.tuning && !out.tempo;
  return out;
}

export const RIFF_FIELDS = [['title', 'Titre'], ['tuning', 'Accordage'], ['bpm', 'Tempo'], ['keyRoot', 'Tonique'], ['keyScale', 'Gamme'], ['chords', 'Accords'], ['tags', 'Tags'], ['notes', 'Notes']];
export const SONG_FIELDS = [['title', 'Titre'], ['tempo', 'Tempo'], ['space', 'Espace'], ['notes', 'Notes']];
const norm = (v) => (Array.isArray(v) ? v.join(', ') : v == null || v === '' ? '' : String(v));
/** Différences de paramètres : [{ key, label, a, b }] */
export function diffFields(a, b, fields = RIFF_FIELDS) {
  return fields.filter(([k]) => norm(a?.[k]) !== norm(b?.[k])).map(([key, label]) => ({ key, label, a: norm(a?.[key]), b: norm(b?.[key]) }));
}
/** Structure d'un morceau → lignes lisibles « Section ×n : riff ×m » */
export function songOutline(song, titles = new Map()) {
  return (song.sections || []).map((s) => `${s.name} ×${s.repeat || 1}${s.tempo ? ` @${s.tempo}` : ''} : ${(s.items || []).map((i) => `${titles.get(i.riffId) || i.riffId}${(i.repeat || 1) > 1 ? ` ×${i.repeat}` : ''}`).join(' + ') || '—'}`);
}
export function diffSongs(a, b, titles = new Map()) {
  const A = songOutline(a, titles), B = songOutline(b, titles);
  const sa = new Set(A), sb = new Set(B);
  return { fields: diffFields(a, b, SONG_FIELDS), removed: A.filter((x) => !sb.has(x)), added: B.filter((x) => !sa.has(x)), identical: A.length === B.length && A.every((x, i) => x === B[i]) };
}
export { measureCapacity };
