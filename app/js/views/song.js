// RIFF VAULT › SONG ARCHITECT : un morceau = des sections, chacune = des riffs existants (référencés, jamais modifiés).
import { h, fmtDur } from '../lib/dom.js';
import * as db from '../lib/db.js';
import { route, go, refresh } from '../router.js';
import { SPACES, untitled, parseTags, emptySong } from '../lib/models.js';
import { section, field, selectEl, toast, confirmBox, empty } from '../ui/common.js';
import { autosaver } from '../ui/autosave.js';
import { SECTION_KINDS, newSection, newItem, moveIn, buildSongTab, kindLabel } from '../tab/arrange.js';
import { toText } from '../tab/export.js';
import { sectionMap, exportSongBundle, guideWav } from '../lib/exports.js';
import { saveFile } from '../lib/platform.js';
import { toMidi } from '../tab/export.js';
import { versionsPanel, playTab } from '../ui/versionsPanel.js';
import { stopSynth } from '../audio/synth.js';
import { slug } from '../lib/dom.js';

const SPACE_OPTIONS = [['', '— aucun —'], ...Object.values(SPACES).map((s) => [s.id, s.label])];
const num = (v, min, max) => { const n = Number(v); return Number.isFinite(n) && v !== '' ? Math.max(min, Math.min(max, Math.round(n))) : null; };

export async function newSong(over = {}) { return db.save('songs', emptySong(over)); }

async function loadRiffs() {
  const riffs = (await db.getAll('riffs')).filter((r) => !r.deletedAt).sort((a, b) => (a.title || '').localeCompare(b.title || ''));
  const tabsByRiff = new Map();
  for (const r of riffs) if (r.tabId) { const t = await db.get('tabs', r.tabId); if (t && !t.deletedAt) tabsByRiff.set(r.id, t.data); }
  return { riffs, tabsByRiff, titles: new Map(riffs.map((r) => [r.id, untitled(r)])) };
}

async function songView({ id }) {
  const song = await db.get('songs', id);
  if (!song || song.deletedAt) return h('div', { class: 'empty' }, h('b', null, 'MORCEAU INTROUVABLE'), h('a', { class: 'btn', href: '#/vault' }, 'Retour'));
  let { riffs, tabsByRiff, titles } = await loadRiffs();
  let secs = JSON.parse(JSON.stringify(song.sections || []));

  const I = {
    title: h('input', { class: 'titleinput', type: 'text', value: song.title, 'aria-label': 'Titre du morceau', placeholder: 'TITRE DU MORCEAU' }),
    space: selectEl(SPACE_OPTIONS, song.space || ''),
    tempo: h('input', { type: 'number', min: 30, max: 300, value: song.tempo ?? 120, 'aria-label': 'Tempo du morceau' }),
    tags: h('input', { type: 'text', value: (song.tags || []).join(', '), placeholder: 'crust, EP, live…' }),
    notes: h('textarea', { 'aria-label': 'Notes', placeholder: 'Idées de structure, transitions, ce que le batteur doit savoir…' }, song.notes || ''),
  };
  const save = autosaver('songs', id, () => ({ title: I.title.value.trim(), space: I.space.value || null, tempo: num(I.tempo.value, 30, 300) || 120, tags: parseTags(I.tags.value), notes: I.notes.value }));
  for (const el of Object.values(I)) { el.addEventListener('input', () => { save.touch(); drawPreview(); }); el.addEventListener('change', save.touch); }

  const commit = async () => { await db.patch('songs', id, { sections: JSON.parse(JSON.stringify(secs)) }); drawSections(); drawPreview(); };
  const secBox = h('div', { class: 'stack', style: { gap: '18px' } });
  const preview = h('div', { class: 'stack' });
  const cur = () => ({ ...song, title: I.title.value.trim() || 'Morceau', tempo: num(I.tempo.value, 30, 300) || 120, notes: I.notes.value, sections: secs });

  function riffOptions() { return [['', '— choisir un riff —'], ...riffs.map((r) => [r.id, `${untitled(r)}${tabsByRiff.has(r.id) ? '' : ' (sans TAB)'}`])]; }
  const picked = new Map();
  function drawSections() {
    secBox.replaceChildren();
    if (!secs.length) secBox.append(empty('AUCUNE SECTION', 'Ajoute une intro, un couplet, un refrain… puis place-y tes riffs.'));
    secs.forEach((sec, si) => {
      // le choix en cours survit à un redessin (une autre section ajoutée entre-temps ne le perd pas)
      const pick = selectEl(riffOptions(), picked.get(sec.id) || '', { 'aria-label': `Ajouter un riff à ${sec.name}`, onchange: (e) => picked.set(sec.id, e.target.value) });
      const nameIn = h('input', { type: 'text', value: sec.name, 'aria-label': 'Nom de la section', onchange: (e) => { sec.name = e.target.value.trim() || kindLabel(sec.kind); commit(); } });
      const kindSel = selectEl(SECTION_KINDS, sec.kind, { 'aria-label': 'Type de section', onchange: (e) => { const was = kindLabel(sec.kind); sec.kind = e.target.value; if (sec.name === was) sec.name = kindLabel(sec.kind); commit(); } });
      const mv = (arr, i, d, label) => h('button', { class: 'btn btn--sm btn--icon', type: 'button', 'aria-label': label, disabled: i + d < 0 || i + d >= arr.length, onclick: () => { const next = moveIn(arr, i, i + d); arr.splice(0, arr.length, ...next); commit(); } }, d < 0 ? '↑' : '↓');
      secBox.append(h('div', { class: 'songsec panel', 'data-section': String(si) },
        h('div', { class: 'songsec__head' },
          h('span', { class: 'kicker' }, String(si + 1).padStart(2, '0')), kindSel, nameIn,
          h('label', { class: 'label' }, 'RÉP. ', h('input', { type: 'number', min: 1, max: 32, value: sec.repeat || 1, 'aria-label': 'Répétitions de la section', style: { width: '72px' }, onchange: (e) => { sec.repeat = num(e.target.value, 1, 32) || 1; commit(); } })),
          h('label', { class: 'label' }, 'BPM ', h('input', { type: 'number', min: 30, max: 300, value: sec.tempo ?? '', placeholder: 'morceau', 'aria-label': 'Tempo de la section', style: { width: '92px' }, onchange: (e) => { sec.tempo = num(e.target.value, 30, 300); commit(); } })),
          h('div', { class: 'btn-row' }, mv(secs, si, -1, 'Monter la section'), mv(secs, si, 1, 'Descendre la section'),
            h('button', { class: 'btn btn--sm', type: 'button', onclick: () => { secs.splice(si + 1, 0, { ...JSON.parse(JSON.stringify(sec)), id: newSection().id, items: sec.items.map((i) => ({ ...i, id: newItem('x').id })) }); commit(); } }, 'DUPLIQUER'),
            h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { if (sec.items.length && !(await confirmBox({ title: 'SUPPRIMER LA SECTION', message: 'La section est retirée du morceau. Les riffs ne sont pas touchés.', confirmLabel: 'RETIRER' }))) return; secs.splice(si, 1); commit(); } }, 'RETIRER'))),
        h('input', { class: 'songsec__note', type: 'text', value: sec.note || '', placeholder: 'Annotation de la section (ex. « sur la grosse caisse seule »)', 'aria-label': 'Annotation de la section', onchange: (e) => { sec.note = e.target.value; commit(); } }),
        h('div', { class: 'stack', style: { gap: '8px' } }, sec.items.map((it, ii) => {
          const missing = !titles.has(it.riffId);
          return h('div', { class: 'songitem', 'data-item': String(ii) },
            h('div', { class: 'songitem__t' }, missing ? h('span', { class: 'muted' }, '(riff supprimé)') : h('a', { href: `#/vault/riff/${it.riffId}` }, titles.get(it.riffId)), !missing && !tabsByRiff.has(it.riffId) ? h('small', { class: 'muted' }, ' · sans TAB : ignoré à l’écoute et à l’export') : ''),
            h('label', { class: 'label' }, '×', h('input', { type: 'number', min: 1, max: 64, value: it.repeat || 1, 'aria-label': 'Répétitions du riff', style: { width: '64px' }, onchange: (e) => { it.repeat = num(e.target.value, 1, 64) || 1; commit(); } })),
            h('label', { class: 'label' }, 'BPM', h('input', { type: 'number', min: 30, max: 300, value: it.tempo ?? '', placeholder: '—', 'aria-label': 'Tempo du riff', style: { width: '80px' }, onchange: (e) => { it.tempo = num(e.target.value, 30, 300); commit(); } })),
            h('input', { type: 'text', value: it.note || '', placeholder: 'annotation', 'aria-label': 'Annotation du riff', style: { flex: '1 1 160px' }, onchange: (e) => { it.note = e.target.value; commit(); } }),
            h('div', { class: 'btn-row' }, mv(sec.items, ii, -1, 'Monter le riff'), mv(sec.items, ii, 1, 'Descendre le riff'),
              h('button', { class: 'btn btn--sm btn--icon', type: 'button', 'aria-label': 'Retirer le riff', onclick: () => { sec.items.splice(ii, 1); commit(); } }, '✕')));
        })),
        h('div', { class: 'btn-row' }, pick, h('button', { class: 'btn btn--sm', type: 'button', onclick: () => { if (!pick.value) { toast('Choisis un riff à ajouter.', { error: true }); return; } sec.items.push(newItem(pick.value)); picked.delete(sec.id); commit(); } }, '+ AJOUTER LE RIFF'))));
    });
  }

  function drawPreview() {
    preview.replaceChildren();
    const s = cur();
    const built = buildSongTab(s, tabsByRiff, { titles });
    if (!built.tab.measures.length) { preview.append(h('p', { class: 'muted' }, 'Place au moins un riff qui possède une tablature pour entendre et exporter le morceau.'), ...built.warnings.filter((w) => !/aucune mesure/.test(w)).map((w) => h('p', { class: 'note' }, w))); return; }
    const map = sectionMap(built.tab, built.items);
    preview.append(
      h('p', null, h('b', null, `${built.tab.measures.length} mesures`), ` · ${fmtDur(map.total)} · ${built.tab.tempo} BPM · ${built.tab.tuningName}`),
      h('table', { class: 'data' }, h('thead', null, h('tr', null, ['Mesure', 'Temps', 'BPM', 'Section', 'Riff'].map((t) => h('th', null, t)))),
        h('tbody', null, map.rows.map((r) => h('tr', null, h('td', null, String(r.bar)), h('td', null, fmtDur(r.time)), h('td', null, String(r.tempo)), h('td', null, r.section), h('td', null, `${r.title} (${r.bars})`))))),
      ...[...new Set(built.warnings)].map((w) => h('p', { class: 'note' }, w)),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn btn--solid', type: 'button', onclick: () => playTab(built.tab) }, '▶ ÉCOUTER LE MORCEAU'), h('button', { class: 'btn', type: 'button', onclick: stopSynth }, '■ STOP')));
  }

  const addSecBtns = h('div', { class: 'btn-row' }, SECTION_KINDS.map(([k, label]) => h('button', { class: 'btn btn--sm', type: 'button', onclick: () => { secs.push(newSection(k)); commit(); } }, '+ ' + label)));
  const slugName = () => slug(I.title.value || 'morceau');
  const exportsRow = h('div', { class: 'btn-row' },
    h('button', { class: 'btn btn--solid', type: 'button', onclick: async () => { try { await save.flush(); const r = await exportSongBundle(id); if (r.saved) toast('Export Logic enregistré (MIDI avec tempos et marqueurs, audio, TAB, guide).'); } catch (e) { toast(e.message, { error: true }); } } }, 'EXPORT LOGIC PRO (ZIP)'),
    h('button', { class: 'btn', type: 'button', onclick: async () => { const b = buildSongTab(cur(), tabsByRiff, { titles }); if (!b.tab.measures.length) return toast('Aucune tablature à exporter.', { error: true }); await saveFile(new Blob([toMidi(b.tab).bytes], { type: 'audio/midi' }), `${slugName()}.mid`); } }, 'MIDI'),
    h('button', { class: 'btn', type: 'button', onclick: async () => { const b = buildSongTab(cur(), tabsByRiff, { titles }); if (!b.tab.measures.length) return toast('Aucune tablature à exporter.', { error: true }); await saveFile(new Blob([toText(b.tab)], { type: 'text/plain;charset=utf-8' }), `${slugName()}.txt`); } }, 'TAB TEXTE'),
    h('button', { class: 'btn', type: 'button', onclick: async () => { const b = buildSongTab(cur(), tabsByRiff, { titles }); const w = b.tab.measures.length && guideWav(b.tab); if (!w) return toast('Aucune note à rendre.', { error: true }); await saveFile(new Blob([w], { type: 'audio/wav' }), `${slugName()}-guide.wav`); } }, 'WAV GUIDE'));

  const versions = versionsPanel({
    store: 'songs', id, flush: async () => { await save.flush(); },
    titles, tabOf: async (v) => { const b = buildSongTab(v.state.fields, tabsByRiff, { titles }); return b.tab.measures.length ? b.tab : null; },
  });
  drawSections(); drawPreview();
  const node = h('div', { class: 'stack', style: { gap: '28px' } },
    h('div', null, h('div', { class: 'crumb' }, h('a', { href: '#/vault' }, '01 — RIFF VAULT'), ' / MORCEAU'), h('div', { class: 'formhead' }, h('div', { style: { flex: '1 1 380px' } }, I.title), save.status)),
    h('div', { class: 'form-grid', style: { '--cols': 4 } }, field('ESPACE', I.space), field('TEMPO (BPM)', I.tempo), field('TAGS', I.tags)),
    section('STRUCTURE', h('div', { class: 'stack' }, secBox, addSecBtns)),
    section('APERÇU ET ÉCOUTE', preview),
    section('NOTES', I.notes),
    section('EXPORTS', h('div', { class: 'stack' }, exportsRow, h('p', { class: 'muted', style: { fontSize: '15px' } }, 'Le ZIP contient le MIDI complet (tempos et marqueurs de sections), un MIDI par section et par riff, tes prises audio d’origine, la TAB, un rendu guide et un guide de reconstruction pour Logic Pro. Aucun fichier de projet .logicx n’est généré.'))),
    h('details', { class: 'drawer' }, h('summary', null, 'VERSIONS'), versions.node),
    h('details', { class: 'drawer' }, h('summary', null, 'ACTIONS'), h('div', { class: 'btn-row' }, h('button', { class: 'btn', type: 'button', onclick: async () => {
      await save.flush(); const src = await db.get('songs', id);
      const copy = await newSong({ ...src, id: undefined, rev: 0, createdAt: undefined, versions: [], title: `${untitled(src)} (COPIE)`, sections: JSON.parse(JSON.stringify(src.sections || [])).map((s) => ({ ...s, id: newSection().id, items: s.items.map((i) => ({ ...i, id: newItem('x').id })) })) });
      toast('Morceau dupliqué (les riffs restent les mêmes).'); go(`/vault/song/${copy.id}`);
    } }, 'DUPLIQUER'), h('button', { class: 'btn', type: 'button', onclick: async () => { if (!(await confirmBox({ title: 'SUPPRIMER LE MORCEAU', message: 'Le morceau ira dans la corbeille. Les riffs ne sont pas touchés.', confirmLabel: 'SUPPRIMER' }))) return; save.dispose(); await db.trash('songs', id); toast('Morceau placé dans la corbeille.', { action: { label: 'ANNULER', run: async () => { await db.untrash('songs', id); go(`/vault/song/${id}`); } } }); go('/vault'); } }, 'SUPPRIMER'))));
  return { node, title: untitled(song, 'Morceau'), cleanup: () => { save.dispose(); stopSynth(); } };
}
export function registerSong() { route('/vault/song/:id', () => 'vault', songView); }
