// Exports groupés (riff, morceau) vers Logic Pro : MIDI avec tempo/marqueurs, audio, tablatures, guide de reconstruction.
// Tout passe par saveFile (platform.js) : aucun autre système d'export. Aucun fichier de projet .logicx n'est généré (impossible hors Logic).
import * as db from './db.js';
import { slug } from './dom.js';
import { zipStore } from './zip.js';
import { saveFile } from './platform.js';
import { toText, toMidi } from '../tab/export.js';
import { toMusicXML } from '../tab/musicxml.js';
import { noteEvents, renderEvents } from '../tab/events.js';
import { encodeWav } from '../audio/encode.js';
import { buildSongTab, songSectionTabs } from '../tab/arrange.js';
import { midiNote, durationOf, measureCapacity } from '../tab/model.js';

const SR = 44100;
const enc = (s) => new TextEncoder().encode(s);
const extOf = (mime = '') => (/wav/.test(mime) ? 'wav' : /mp4|aac|m4a/.test(mime) ? 'm4a' : /ogg/.test(mime) ? 'ogg' : /mpeg|mp3/.test(mime) ? 'mp3' : /webm/.test(mime) ? 'webm' : 'bin');
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Rendu guide (synthèse de corde pincée) d'une tablature en WAV 24 bits mono — null si aucune note. */
export function guideWav(tab) {
  const { events } = noteEvents(tab);
  if (!events.length) return null;
  return encodeWav([renderEvents(events, SR, { instrument: 'heavy' })], SR, { bits: 24 });
}

/** Position de chaque section dans le morceau assemblé : temps (s) et mesure (base 1), pour reconstruire l'arrangement dans Logic. */
export function sectionMap(tab, items) {
  // durée cumulée mesure par mesure en tenant compte des changements de tempo
  const starts = []; let t = 0, tempo = tab.tempo;
  tab.measures.forEach((m, i) => { if (m.tempo) tempo = m.tempo; starts.push({ t, tempo }); t += (measureCapacity(tab, i) / 48) * (60 / tempo); });
  return { starts, total: t, rows: items.map((it) => ({ ...it, bar: it.startBar + 1, time: starts[it.startBar]?.t ?? 0, tempo: starts[it.startBar]?.tempo ?? tab.tempo })) };
}
export function songGuideText(song, tab, items, warnings = [], files = []) {
  const { rows, total } = sectionMap(tab, items);
  const L = [];
  L.push(`${song.title || 'Morceau'} — guide de reconstruction pour Logic Pro`, '='.repeat(60), '');
  L.push(`Tempo de départ : ${tab.tempo} BPM · Signature : ${tab.timeSig.join('/')} · Accordage : ${tab.tuning.map(midiNote).join(' ')} (${tab.tuningName || ''})`);
  L.push(`Durée : ${mmss(total)} · ${tab.measures.length} mesures`, '');
  L.push('ARRANGEMENT (mesure Logic = mesure de ce guide)', '-'.repeat(40));
  for (const r of rows) L.push(`mesure ${String(r.bar).padStart(3)} · ${mmss(r.time).padStart(5)} · ${r.tempo} BPM · ${r.section} · ${r.title} (${r.bars} mesure${r.bars > 1 ? 's' : ''})`);
  if (song.notes) L.push('', 'NOTES', '-'.repeat(40), song.notes);
  L.push('', 'DANS LOGIC PRO', '-'.repeat(40),
    '1. Crée un projet au tempo de départ ci-dessus et la même signature.',
    '2. Fichier › Importer › Fichier MIDI : choisis MORCEAU.mid. Réponds « Oui » pour importer les tempos : la carte de tempo et les marqueurs de sections arrivent avec les notes.',
    '3. Pour des pistes séparées par section, importe les fichiers du dossier sections/ et place-les aux mesures indiquées ci-dessus.',
    '4. Les fichiers audio du dossier audio/ sont tes prises d’origine : glisse-les dans la fenêtre Pistes, au début de la mesure voulue.',
    '5. MORCEAU-guide.wav est un rendu de repère (synthèse de corde pincée), pas ton jeu : utile pour caler, pas pour le mix.');
  L.push('', 'FICHIERS', '-'.repeat(40), ...files.map((f) => '· ' + f));
  if (warnings.length) L.push('', 'POINTS D’ATTENTION', '-'.repeat(40), ...warnings.map((w) => '· ' + w));
  L.push('', 'Aucun fichier de projet .logicx n’est généré : ce format n’est pas écrivable en dehors de Logic Pro.');
  return L.join('\n') + '\n';
}

async function tabsAndTitles(song) {
  const tabsByRiff = new Map(), titles = new Map(), riffs = new Map();
  for (const s of song.sections || []) for (const it of s.items || []) {
    if (riffs.has(it.riffId)) continue;
    const r = await db.get('riffs', it.riffId);
    if (!r || r.deletedAt) { titles.set(it.riffId, '(riff supprimé)'); continue; }
    riffs.set(r.id, r); titles.set(r.id, r.title || 'SANS TITRE');
    const t = r.tabId ? await db.get('tabs', r.tabId) : null;
    if (t && !t.deletedAt) tabsByRiff.set(r.id, t.data);
  }
  return { tabsByRiff, titles, riffs };
}
async function takeFiles(riff, folder, used) {
  const out = [];
  for (const id of riff.takes || []) {
    const b = await db.getBlobRec(id);
    if (!b?.blob) continue;
    let name = `${folder}/${slug(b.name || 'prise')}.${extOf(b.mime || b.blob.type)}`; let k = 2;
    while (used.has(name)) name = name.replace(/(-\d+)?(\.[a-z0-9]+)$/, `-${k++}$2`);
    used.add(name); out.push({ name, data: new Uint8Array(await b.blob.arrayBuffer()) });
  }
  return out;
}

/** Entrées du ZIP d'un morceau. Pur côté format ; lit la base pour les riffs/prises. */
export async function songBundleEntries(songId) {
  const song = await db.get('songs', songId);
  if (!song) throw new Error('Morceau introuvable');
  const { tabsByRiff, titles, riffs } = await tabsAndTitles(song);
  const built = buildSongTab(song, tabsByRiff, { titles });
  if (!built.tab.measures.length) throw new Error('Le morceau ne contient aucune tablature à exporter. Ajoute des riffs qui ont une TAB.');
  const base = slug(song.title || 'morceau');
  const entries = [], files = [], used = new Set();
  const add = (name, data) => { entries.push({ name: `${base}/${name}`, data: typeof data === 'string' ? enc(data) : data }); files.push(name); };
  add('MORCEAU.mid', toMidi(built.tab).bytes);
  add('TAB/MORCEAU.txt', toText(built.tab));
  add('TAB/MORCEAU.musicxml', toMusicXML(built.tab).xml);
  const wav = guideWav(built.tab); if (wav) add('MORCEAU-guide.wav', wav);
  songSectionTabs(song, tabsByRiff, { titles }).forEach((s, i) => { add(`sections/${String(i + 1).padStart(2, '0')}-${slug(s.name)}.mid`, toMidi(s.tab).bytes); });
  const seen = new Set();
  for (const s of song.sections || []) for (const it of s.items || []) {
    if (seen.has(it.riffId)) continue; seen.add(it.riffId);
    const r = riffs.get(it.riffId); if (!r) continue;
    const t = tabsByRiff.get(r.id);
    if (t) add(`riffs/${slug(r.title)}.mid`, toMidi(t).bytes);
    for (const f of await takeFiles(r, `${base}/audio/${slug(r.title)}`, used)) { entries.push(f); files.push(f.name.slice(base.length + 1)); }
  }
  entries.push({ name: `${base}/LOGIC-LISEZMOI.txt`, data: enc(songGuideText(song, built.tab, built.items, built.warnings, files)) });
  return { entries, base, built };
}
export async function exportSongBundle(songId) {
  const { entries, base } = await songBundleEntries(songId);
  return saveFile(await zipStore(entries), `${base}-logic.zip`);
}

/** Entrées du ZIP d'un riff : MIDI, TAB texte, MusicXML, rendu guide, prises d'origine, fiche. */
export async function riffBundleEntries(riffId) {
  const r = await db.get('riffs', riffId);
  if (!r) throw new Error('Riff introuvable');
  const base = slug(r.title || 'riff');
  const tabRec = r.tabId ? await db.get('tabs', r.tabId) : null;
  const tab = tabRec && !tabRec.deletedAt ? tabRec.data : null;
  const entries = []; const used = new Set();
  const add = (name, data) => entries.push({ name: `${base}/${name}`, data: typeof data === 'string' ? enc(data) : data });
  const info = [`${r.title || 'SANS TITRE'}`, `Accordage : ${r.tuning || 'standard'}`, r.bpm ? `Tempo : ${r.bpm} BPM` : '', r.chords ? `Accords : ${r.chords}` : '', (r.tags || []).length ? `Tags : ${r.tags.join(', ')}` : '', r.notes ? `\nNotes :\n${r.notes}` : ''].filter(Boolean).join('\n');
  add('FICHE.txt', info + '\n');
  if (tab) { add(`${base}.mid`, toMidi(tab).bytes); add(`${base}.txt`, toText(tab)); add(`${base}.musicxml`, toMusicXML(tab).xml); const w = guideWav(tab); if (w) add(`${base}-guide.wav`, w); }
  else if (r.tab) add(`${base}.txt`, r.tab);
  for (const f of await takeFiles(r, `${base}/prises`, used)) entries.push(f);
  return { entries, base, hasTab: !!tab };
}
export async function exportRiffBundle(riffId) {
  const { entries, base } = await riffBundleEntries(riffId);
  return saveFile(await zipStore(entries), `${base}.zip`);
}
export { durationOf };
