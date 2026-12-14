// 01 — RIFF VAULT : bibliothèque et composition (riffs, projets, prises audio).
import { h, fmtDate, debounce } from '../lib/dom.js';
import * as db from '../lib/db.js';
import { route, go, currentQuery } from '../router.js';
import { SPACES, STATUSES, emptyRiff, emptyProject, spaceLabel, untitled, parseTags, trashRiff, restoreRiff } from '../lib/models.js';
import { pageHead, section, ledger, ledgerRow, empty, field, selectEl, toast, tags, confirmBox } from '../ui/common.js';
import { autosaver } from '../ui/autosave.js';
import { takesPanel } from '../ui/takes.js';
import { tabPanel } from '../ui/tabPanel.js';
import { photoGallery } from '../ui/photos.js';
import { SCALES, TUNINGS, NOTE_SHARP, NOTE_FLAT, parseProgression, powerChordShape, tuningMidis, tuningById, tabTemplate, chordVoicing, transposeChordName, prefersFlat, noteName } from '../audio/theory.js';
import { renderProgression, playFloat, stopSynth } from '../audio/synth.js';
import { registerSong, newSong } from './song.js';
import { SECTION_KINDS, newSection, newItem } from '../tab/arrange.js';
import { slug } from '../lib/dom.js';
import { versionsPanel } from '../ui/versionsPanel.js';
import { exportRiffBundle } from '../lib/exports.js';
import { saveFile } from '../lib/platform.js';
import { toMidi, toText } from '../tab/export.js';
import { modal, lede } from '../ui/common.js';
import { filterRiffs, defaultFilters, activeCount, allTags, SORTS } from '../lib/riffFilter.js';

const KEY_OPTIONS = [['', '—'], ...NOTE_SHARP.map((n, i) => [String(i), n])];
const SCALE_OPTIONS = Object.entries(SCALES).map(([k, v]) => [k, v.label]);
const TUNING_OPTIONS = TUNINGS.map((t) => [t.id, t.label]);
const SPACE_OPTIONS = [['', '— aucun —'], ...Object.values(SPACES).map((s) => [s.id, s.label])];

const SCALE_SHORT = { minor: 'min', phrygian: 'phrygien', phrygianDominant: 'phryg. dom.', harmonicMinor: 'min. harm.', locrian: 'locrien', dorian: 'dorien', doubleHarmonic: 'dbl harm.', minorPent: 'pent. min', bluesMinor: 'blues min', major: 'maj', lydian: 'lydien', mixolydian: 'mixolydien', majorPent: 'pent. maj', wholeTone: 'ton entier', diminished: 'dim.' };
export const riffMeta = (r) => [r.tuning && r.tuning !== 'standard' ? tuningById(r.tuning).label : null, r.bpm ? `${r.bpm} BPM` : null, r.keyRoot != null && r.keyRoot !== '' ? `${NOTE_SHARP[r.keyRoot]} ${SCALE_SHORT[r.keyScale] || ''}`.trim() : null, r.tabId ? 'TAB' : null, r.takes?.length ? `${r.takes.length} prise${r.takes.length > 1 ? 's' : ''}` : null].filter(Boolean).join(' · ') || fmtDate(r.updatedAt);

export async function newRiff(over = {}) {
  return db.save('riffs', { ...emptyRiff(), title: over.title || '', ...over });
}
export async function quickRecord(space = null) {
  const d = new Date();
  const label = `IDÉE ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const r = await newRiff({ title: label, space });
  go(`/vault/riff/${r.id}?rec=1`);
}

// ---------- Liste ----------
async function listView() {
  let tab = 'riffs';
  const filters = defaultFilters();
  const root = h('div');
  const body = h('div', { class: 'stack' });

  const projects = await db.getAll('projects');
  const projName = new Map(projects.map((p) => [p.id, untitled(p)]));

  async function draw() {
    body.replaceChildren();
    if (tab === 'riffs') {
      const every = await db.getAll('riffs');
      const riffs = filterRiffs(every, filters);
      refreshTags(every);
      body.append(riffs.length
        ? ledger(riffs.map((r) => ledgerRow({ href: `#/vault/riff/${r.id}`, title: untitled(r), star: r.favorite, meta: [r.space ? spaceLabel(r.space) : null, riffMeta(r)].filter(Boolean).join(' · ') })))
        : empty('AUCUN RIFF', activeCount(filters) ? 'Aucun résultat avec ces filtres.' : 'Capture ta première idée : enregistre-la ou écris-la.', filters.q ? null : h('button', { class: 'btn btn--solid', type: 'button', onclick: createRiff }, 'NOUVEAU RIFF')));
    } else if (tab === 'songs') {
      const list = (await db.getAll('songs')).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      body.append(list.length
        ? ledger(list.map((x) => ledgerRow({ href: `#/vault/song/${x.id}`, title: untitled(x), meta: [x.space ? spaceLabel(x.space) : null, x.tempo ? `${x.tempo} BPM` : null, `${(x.sections || []).length} section${(x.sections || []).length > 1 ? 's' : ''}`].filter(Boolean).join(' · ') })))
        : empty('AUCUN MORCEAU', 'Assemble tes riffs en intro, couplet, refrain… sans toucher aux riffs eux-mêmes.', h('button', { class: 'btn btn--solid', type: 'button', onclick: createSong }, 'NOUVEAU MORCEAU')));
    } else {
      const list = (await db.getAll('projects')).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      const riffs = await db.getAll('riffs');
      body.append(list.length
        ? ledger(list.map((p) => ledgerRow({ href: `#/vault/project/${p.id}`, title: untitled(p), meta: [p.space ? spaceLabel(p.space) : null, p.status, `${riffs.filter((r) => r.projectId === p.id).length} riffs`].filter(Boolean).join(' · ') })))
        : empty('AUCUN PROJET', 'Regroupe tes riffs dans un projet : un EP, un split, une démo.', h('button', { class: 'btn btn--solid', type: 'button', onclick: createProject }, 'NOUVEAU PROJET')));
    }
  }
  async function createRiff() { const r = await newRiff({ title: 'NOUVEAU RIFF', space: filters.space || null }); go(`/vault/riff/${r.id}`); }
  async function createSong() { const x = await newSong({ title: 'NOUVEAU MORCEAU', space: filters.space || null }); go(`/vault/song/${x.id}`); }
  async function createProject() { const p = await db.save('projects', emptyProject({ title: 'NOUVEAU PROJET', space: filters.space || null })); go(`/vault/project/${p.id}`); }

  const tabsEl = h('div', { class: 'tabs', role: 'tablist' },
    ['riffs', 'songs', 'projects'].map((t) => h('button', { class: 'tab', role: 'tab', type: 'button', 'aria-selected': String(t === tab), id: `tab-${t}`, onclick: (e) => { tab = t; [...tabsEl.children].forEach((b) => b.setAttribute('aria-selected', String(b === e.currentTarget))); toolbar.hidden = t !== 'riffs'; more.hidden = t !== 'riffs'; drawActions(); draw(); } }, t === 'riffs' ? 'RIFFS' : t === 'songs' ? 'MORCEAUX' : 'PROJETS')));

  const q = h('input', { type: 'search', placeholder: 'Rechercher : titre, tag, accord…', 'aria-label': 'Rechercher', oninput: debounce((e) => { filters.q = e.target.value; draw(); }, 200) });
  const sel = (opts, value, label, key) => selectEl(opts, value, { 'aria-label': label, style: { width: 'auto' }, onchange: (e) => { filters[key] = e.target.value; draw(); } });
  const tagSel = sel([['', 'Tous les tags']], '', 'Tag', 'tag');
  const refreshTags = (every) => { const cur = filters.tag; tagSel.replaceChildren(...[['', 'Tous les tags'], ...allTags(every).map((t) => [t, t])].map(([v, l]) => h('option', { value: v, selected: v === cur }, l))); };
  const num = (key, label, ph) => h('input', { type: 'number', min: 20, max: 400, placeholder: ph, 'aria-label': label, style: { width: '96px' }, oninput: debounce((e) => { filters[key] = e.target.value; draw(); }, 200) });
  const toggle = (key, text) => h('button', { class: 'btn', type: 'button', 'aria-pressed': 'false', onclick: (e) => { filters[key] = !filters[key]; e.currentTarget.setAttribute('aria-pressed', String(filters[key])); draw(); } }, text);
  const toolbar = h('div', { class: 'toolbar' },
    h('div', { class: 'field' }, q),
    sel([['', 'Tous les espaces'], ...Object.values(SPACES).map((s) => [s.id, s.label])], '', 'Espace', 'space'),
    toggle('fav', '★ FAVORIS'));
  const more = h('details', { class: 'filters' },
    h('summary', null, 'FILTRES ET TRI'),
    h('div', { class: 'toolbar' },
      sel([['', 'Tous accordages'], ...TUNING_OPTIONS], '', 'Accordage', 'tuning'),
      tagSel,
      sel([['', 'Toutes tonalités'], ...NOTE_SHARP.map((n, i) => [String(i), `Tonique ${n}`])], '', 'Tonalité', 'keyRoot'),
      num('bpmMin', 'Tempo minimum', 'BPM MIN'), num('bpmMax', 'Tempo maximum', 'BPM MAX'),
      sel([['', 'Toutes les dates'], ['1', 'Dernières 24 h'], ['7', '7 derniers jours'], ['30', '30 derniers jours']], '', 'Période', 'period'),
      toggle('hasTab', 'AVEC TAB'), toggle('hasAudio', 'AVEC AUDIO'),
      sel(SORTS, 'recent', 'Tri', 'sort'),
      h('button', { class: 'btn btn--sm', type: 'button', onclick: () => { Object.assign(filters, defaultFilters()); root.querySelectorAll('.toolbar input, .toolbar select').forEach((el) => { if (el.tagName === 'SELECT') el.selectedIndex = 0; else el.value = ''; }); root.querySelectorAll('.toolbar button[aria-pressed]').forEach((b) => b.setAttribute('aria-pressed', 'false')); draw(); } }, 'TOUT RÉINITIALISER')));

  const LEDE = { riffs: 'Une idée par fiche : prise audio, tablature, accords.', songs: 'Un morceau assemble tes riffs en sections, sans jamais les modifier.', projects: 'Un projet regroupe des riffs : EP, split, démo.' };
  const actions = h('div', { class: 'btn-row', style: { marginBottom: '22px' } });
  const ledeEl = lede('');
  function drawActions() {
    ledeEl.textContent = LEDE[tab];
    actions.replaceChildren(...(tab === 'riffs'
      ? [h('button', { class: 'btn btn--solid btn--rec', type: 'button', onclick: () => quickRecord(filters.space || null) }, 'ENREGISTRER UNE IDÉE'), h('button', { class: 'btn', type: 'button', onclick: createRiff }, 'NOUVEAU RIFF')]
      : tab === 'songs' ? [h('button', { class: 'btn btn--solid', type: 'button', onclick: createSong }, 'NOUVEAU MORCEAU')]
        : [h('button', { class: 'btn btn--solid', type: 'button', onclick: createProject }, 'NOUVEAU PROJET')]));
  }
  drawActions();
  root.append(
    pageHead({ num: '01', title: 'Riff Vault', subtitle: 'Bibliothèque et composition' }),
    tabsEl, ledeEl, actions, toolbar, more, body);
  await draw();
  return { node: root, title: 'Riff Vault' };
}

// ---------- Fiche riff ----------
async function riffView({ id }) {
  const r = await db.get('riffs', id);
  if (!r || r.deletedAt) return h('div', { class: 'empty' }, h('b', null, 'RIFF INTROUVABLE'), h('a', { class: 'btn', href: '#/vault' }, 'Retour à la bibliothèque'));
  const projects = await db.getAll('projects');
  const autoRec = currentQuery().get('rec') === '1';
  if (autoRec) history.replaceState(null, '', `#/vault/riff/${id}`);

  const I = {
    title: h('input', { class: 'titleinput', type: 'text', value: r.title, 'aria-label': 'Titre du riff', placeholder: 'TITRE DU RIFF' }),
    project: selectEl([['', '— aucun —'], ...projects.map((p) => [p.id, untitled(p)])], r.projectId || ''),
    space: selectEl(SPACE_OPTIONS, r.space || ''),
    tuning: selectEl(TUNING_OPTIONS, r.tuning || 'standard'),
    bpm: h('input', { type: 'number', min: 30, max: 300, inputmode: 'numeric', value: r.bpm ?? '', placeholder: '—' }),
    keyRoot: selectEl(KEY_OPTIONS, r.keyRoot != null ? String(r.keyRoot) : ''),
    keyScale: selectEl(SCALE_OPTIONS, r.keyScale || 'minor'),
    tags: h('input', { type: 'text', value: (r.tags || []).join(', '), placeholder: 'crust, d-beat, lent…' }),
    chords: h('input', { type: 'text', value: r.chords || '', placeholder: 'ex. E5 G5 A5 E5   ou   Am - F - G', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' }),
    tab: h('textarea', { class: 'tabbox', spellcheck: 'false', 'aria-label': 'Tablature', placeholder: 'Colle ou écris ta tablature ici…' }, r.tab || ''),
    notes: h('textarea', { 'aria-label': 'Notes', placeholder: 'Intentions, feeling, placement du batteur, idées de structure…' }, r.notes || ''),
  };
  const collect = () => ({
    title: I.title.value.trim(), projectId: I.project.value || null, space: I.space.value || null, tuning: I.tuning.value,
    bpm: I.bpm.value ? Number(I.bpm.value) : null, keyRoot: I.keyRoot.value === '' ? null : Number(I.keyRoot.value), keyScale: I.keyScale.value,
    tags: parseTags(I.tags.value), chords: I.chords.value.trim(), tab: I.tab.value, notes: I.notes.value,
  });
  const save = autosaver('riffs', id, collect);
  const prog = h('div', { class: 'stack' });
  const drawProg = () => { renderProgPanel(prog, I); };
  for (const el of Object.values(I)) el.addEventListener('input', () => { save.touch(); if (el === I.chords || el === I.tuning) drawProg(); });
  for (const el of [I.project, I.space, I.tuning, I.keyRoot, I.keyScale]) el.addEventListener('change', () => { save.touch(); drawProg(); });

  let fav = !!r.favorite;
  const favBtn = h('button', { class: 'btn', type: 'button', 'aria-pressed': String(fav), onclick: async () => { fav = !fav; favBtn.setAttribute('aria-pressed', String(fav)); await db.patch('riffs', id, { favorite: fav }); } }, '★ FAVORI');

  // report d'une analyse (tempo / tonalité / accords) dans les champs de la fiche : passe par le formulaire, donc par l'autosave
  const fire = (el) => { el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
  const applyAnalysis = (o) => {
    if (o.bpm != null) { I.bpm.value = String(o.bpm); fire(I.bpm); }
    if (o.keyRoot != null) { I.keyRoot.value = String(o.keyRoot); fire(I.keyRoot); I.keyScale.value = o.keyScale || 'minor'; fire(I.keyScale); }
    if (o.chords) { I.chords.value = o.chords; fire(I.chords); }
    save.touch();
  };
  const takes = takesPanel({ store: 'riffs', id, autoStart: autoRec, onAnalysisApply: applyAnalysis });
  drawProg();
  const tabPan = await tabPanel({ riffId: id, getRiff: collect, getLegacyText: () => I.tab.value });
  const photos = photoGallery({ store: 'riffs', id, field: 'photos', label: 'Photo du riff' });

  const versions = versionsPanel({ store: 'riffs', id, flush: async () => { await save.flush(); await tabPan.flush(); } });
  const currentTab = async () => { await save.flush(); await tabPan.flush(); const cur = await db.get('riffs', id); const t = cur.tabId ? await db.get('tabs', cur.tabId) : null; return t && !t.deletedAt ? t.data : null; };
  const exportOne = async (kind) => {
    const t = await currentTab();
    if (!t) return toast('Ce riff n’a pas de tablature structurée à exporter (utilise l’éditeur de TAB ci-dessus).', { error: true });
    const base = slug(I.title.value || 'riff');
    if (kind === 'mid') await saveFile(new Blob([toMidi(t).bytes], { type: 'audio/midi' }), `${base}.mid`);
    else await saveFile(new Blob([toText(t)], { type: 'text/plain;charset=utf-8' }), `${base}.txt`);
  };
  async function duplicate() {
    await save.flush(); await tabPan.flush(); const src = await db.get('riffs', id);
    const copy = await newRiff({ ...src, id: undefined, rev: 0, createdAt: undefined, title: `${untitled(r)} (COPIE)`, takes: [], photos: [], favorite: false, tabId: null, versions: [] });
    if (src.tabId) { const tr = await db.get('tabs', src.tabId); if (tr && !tr.deletedAt) { const t2 = await db.save('tabs', { riffId: copy.id, title: tr.title, data: JSON.parse(JSON.stringify(tr.data)) }); await db.patch('riffs', copy.id, { tabId: t2.id }); } }
    toast('Riff dupliqué (sans les prises ni les photos).'); go(`/vault/riff/${copy.id}`);
  }
  async function addToSong() {
    await save.flush();
    const songs = (await db.getAll('songs')).filter((x) => !x.deletedAt);
    const sel = selectEl([['__new', '+ NOUVEAU MORCEAU'], ...songs.map((x) => [x.id, untitled(x)])], songs[0]?.id || '__new', { 'aria-label': 'Morceau' });
    const secSel = selectEl(SECTION_KINDS, 'verse', { 'aria-label': 'Section' });
    modal({ title: 'AJOUTER À UN MORCEAU', body: h('div', { class: 'stack' }, field('MORCEAU', sel), field('SECTION', secSel), h('p', { class: 'muted' }, 'Le riff est référencé : le morceau ne le modifie jamais.')),
      actions: [{ id: 'cancel', label: 'ANNULER' }, { id: 'ok', label: 'AJOUTER', primary: true, run: async () => {
        let song = sel.value === '__new' ? await newSong({ title: `${untitled(r, 'Riff')} — MORCEAU`, tempo: Number(I.bpm.value) || 120 }) : await db.get('songs', sel.value);
        const kind = secSel.value; const label = SECTION_KINDS.find(([k]) => k === kind)[1];
        const sections = JSON.parse(JSON.stringify(song.sections || []));
        let sec = sections.find((x) => x.kind === kind && x.name === label);
        if (!sec) { sec = newSection(kind); sections.push(sec); }
        sec.items.push(newItem(id));
        await db.patch('songs', song.id, { sections });
        toast('Riff ajouté au morceau.', { action: { label: 'OUVRIR', run: () => go(`/vault/song/${song.id}`) } });
      } }] });
  }
  const legacy = (r.tab || '').trim() ? h('details', { class: 'tabed__legacy' }, h('summary', null, 'ANCIENNE TAB EN TEXTE (copier / coller)'),
    I.tab, h('div', { class: 'btn-row' }, h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { if (I.tab.value.trim() && !(await confirmBox({ title: 'GABARIT DE TABLATURE', message: 'Remplacer le texte actuel par un gabarit vide ?', confirmLabel: 'REMPLACER' }))) return; I.tab.value = tabTemplate(I.tuning.value); save.touch(); } }, 'INSÉRER UN GABARIT'))) : '';
  const takesSec = section('PRISES AUDIO', h('div', { class: 'stack' }, lede('Joue, enregistre. ANALYSER propose tempo, tonalité et accords, à reporter d’un geste dans la fiche.'), takes));
  if (autoRec) requestAnimationFrame(() => takesSec.scrollIntoView({ block: 'start' }));
  const node = h('div', { class: 'stack', style: { gap: '28px' } },
    h('div', null,
      h('div', { class: 'crumb' }, h('a', { href: '#/vault' }, '01 — RIFF VAULT'), ' / RIFF'),
      h('div', { class: 'formhead' }, h('div', { style: { flex: '1 1 380px' } }, I.title), h('div', { class: 'btn-row' }, save.status, favBtn))),
    h('div', { class: 'inspector' }, field('ACCORDAGE', I.tuning), field('TEMPO (BPM)', I.bpm)),
    takesSec,
    section('TABLATURE', h('div', { class: 'stack' }, tabPan.node, legacy)),
    section('NOTES', I.notes),
    section('PHOTOS', photos.node),
    h('details', { class: 'drawer', id: 'riff-sort' }, h('summary', null, 'CLASSER — espace, projet, tags'),
      h('div', { class: 'form-grid', style: { '--cols': 3 } }, field('ESPACE', I.space), field('PROJET', I.project), field('TAGS', I.tags))),
    h('details', { class: 'drawer', id: 'riff-theory' }, h('summary', null, 'ACCORDS ET TONALITÉ — facultatif'),
      h('div', { class: 'stack' }, lede('Pour qui connaît les accords : rien ici n’est nécessaire pour enregistrer ou écrire la TAB.'),
        field('TONALITÉ', h('div', { class: 'row', style: { flexWrap: 'nowrap' } }, I.keyRoot, I.keyScale), { id: 'k' }),
        field('ACCORDS', I.chords), prog)),
    h('details', { class: 'drawer' }, h('summary', null, 'VERSIONS'), versions.node),
    h('details', { class: 'drawer', id: 'actions' }, h('summary', null, 'ACTIONS'), h('div', { class: 'stack' },
      h('div', { class: 'btn-row' },
        h('a', { class: 'btn', href: `#/lab/harmonic?riff=${id}` }, 'OUVRIR DANS RIFF LAB'),
        h('button', { class: 'btn', type: 'button', onclick: addToSong }, 'AJOUTER À UN MORCEAU'),
        h('button', { class: 'btn', type: 'button', onclick: duplicate }, 'DUPLIQUER')),
      h('div', { class: 'btn-row' }, h('span', { class: 'label' }, 'EXPORTER'),
        h('button', { class: 'btn', type: 'button', onclick: () => exportOne('mid') }, 'MIDI'),
        h('button', { class: 'btn', type: 'button', onclick: () => exportOne('txt') }, 'TAB TEXTE'),
        h('button', { class: 'btn', type: 'button', onclick: async () => { try { await save.flush(); await tabPan.flush(); const r2 = await exportRiffBundle(id); if (r2.saved) toast('Pack du riff enregistré (MIDI, TAB, rendu guide, prises audio, fiche).'); } catch (e) { toast(e.message, { error: true }); } } }, 'PACK COMPLET (ZIP)')),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn', type: 'button', onclick: async () => {
        const ok = await confirmBox({ title: 'SUPPRIMER LE RIFF', message: 'Le riff et ses prises iront dans la corbeille (restaurable depuis DONNÉES).', confirmLabel: 'SUPPRIMER' });
        if (!ok) return; save.dispose(); await trashRiff(id); toast('Riff placé dans la corbeille.', { action: { label: 'ANNULER', run: async () => { await restoreRiff(id); go(`/vault/riff/${id}`); } } }); go('/vault');
      } }, 'SUPPRIMER')))));
  return { node, title: untitled(r, 'Riff'), cleanup: () => { save.dispose(); tabPan.dispose(); photos.dispose(); stopSynth(); } };
}

function renderProgPanel(host, I) {
  host.replaceChildren();
  const text = I.chords.value;
  if (!text.trim()) { host.append(h('p', { class: 'muted' }, 'Écris les accords séparés par des espaces ou des tirets : ils sont analysés, les formes de power chords s’affichent pour l’accordage choisi, et tu peux les écouter.')); return; }
  const { chords, unknown } = parseProgression(text);
  const tuning = I.tuning.value;
  const midis = tuningMidis(tuning);
  const flat = I.keyRoot.value !== '' ? prefersFlat(Number(I.keyRoot.value), I.keyScale.value) : /b/.test(text);
  if (unknown.length) host.append(h('p', { class: 'note' }, `Non reconnu : ${unknown.join(', ')}. Formats acceptés : Am, F#5, Bbmaj7, Dsus4, Em7b5, Gdim…`));
  if (!chords.length) return;
  host.append(h('div', { class: 'chordchips' }, chords.map((c) => {
    const s = powerChordShape(midis, c.rootPc);
    return h('button', { class: 'chordchip', type: 'button', title: 'Écouter cet accord', onclick: () => { const sr = 44100; playFloat(renderProgression([{ ...c, beats: 2 }], { tuning, bpm: 100, sr }), sr); } },
      h('b', null, c.name), h('small', null, `power ${s.label}`));
  })));
  const bpm = Number(I.bpm.value) || 80;
  let dist = false;
  const btnPlay = h('button', { class: 'btn btn--sm', type: 'button', onclick: () => { const sr = 44100; playFloat(renderProgression(chords.map((c) => ({ ...c, beats: 4 })), { tuning, bpm, sr, drive: dist ? 4 : 1 }), sr); } }, '▶ ÉCOUTER LA PROGRESSION');
  const btnDist = h('button', { class: 'btn btn--sm', type: 'button', 'aria-pressed': 'false', onclick: (e) => { dist = !dist; e.currentTarget.setAttribute('aria-pressed', String(dist)); } }, 'SATURÉ');
  const tr = (n) => h('button', { class: 'btn btn--sm', type: 'button', onclick: () => { I.chords.value = chords.map((c) => transposeChordName(c.name, n, flat)).join(' '); I.chords.dispatchEvent(new Event('input', { bubbles: true })); } }, n > 0 ? `+${n}` : `${n}`);
  host.append(h('div', { class: 'btn-row' }, btnPlay, btnDist, h('span', { class: 'label', style: { marginLeft: '8px' } }, 'TRANSPOSER'), tr(-2), tr(-1), tr(1), tr(2)),
    h('p', { class: 'muted', style: { fontSize: '15px' } }, 'Écoute = synthèse de corde pincée pour vérifier l’harmonie, pas une simulation d’ampli. Les formes « power » sont données pour les trois cordes graves.'));
}

// ---------- Fiche projet ----------
async function projectView({ id }) {
  const p = await db.get('projects', id);
  if (!p || p.deletedAt) return h('div', { class: 'empty' }, h('b', null, 'PROJET INTROUVABLE'), h('a', { class: 'btn', href: '#/vault' }, 'Retour'));
  const I = {
    title: h('input', { class: 'titleinput', type: 'text', value: p.title, 'aria-label': 'Titre du projet', placeholder: 'TITRE DU PROJET' }),
    status: selectEl(STATUSES, p.status || 'IDÉE'),
    space: selectEl(SPACE_OPTIONS, p.space || ''),
    bpm: h('input', { type: 'number', min: 30, max: 300, value: p.bpm ?? '', placeholder: '—' }),
    tags: h('input', { type: 'text', value: (p.tags || []).join(', ') }),
    notes: h('textarea', { 'aria-label': 'Notes' }, p.notes || ''),
  };
  const save = autosaver('projects', id, () => ({ title: I.title.value.trim(), status: I.status.value, space: I.space.value || null, bpm: I.bpm.value ? Number(I.bpm.value) : null, tags: parseTags(I.tags.value), notes: I.notes.value }));
  for (const el of Object.values(I)) { el.addEventListener('input', save.touch); el.addEventListener('change', save.touch); }
  const riffs = (await db.getAll('riffs')).filter((r) => r.projectId === id).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const node = h('div', { class: 'stack', style: { gap: '28px' } },
    h('div', null, h('div', { class: 'crumb' }, h('a', { href: '#/vault' }, '01 — RIFF VAULT'), ' / PROJET'),
      h('div', { class: 'formhead' }, h('div', { style: { flex: '1 1 380px' } }, I.title), save.status)),
    h('div', { class: 'form-grid', style: { '--cols': 4 } }, field('STATUT', I.status), field('ESPACE', I.space), field('TEMPO (BPM)', I.bpm), field('TAGS', I.tags)),
    section(`RIFFS (${riffs.length})`, riffs.length ? ledger(riffs.map((r) => ledgerRow({ href: `#/vault/riff/${r.id}`, title: untitled(r), star: r.favorite, meta: riffMeta(r) }))) : empty('AUCUN RIFF', 'Assigne des riffs à ce projet depuis leur fiche, ou crées-en un ici.'),
      h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { await save.flush(); const r = await newRiff({ title: 'NOUVEAU RIFF', projectId: id, space: p.space, bpm: p.bpm }); go(`/vault/riff/${r.id}`); } }, '+ RIFF')),
    section('NOTES', I.notes),
    section('ACTIONS', h('button', { class: 'btn', type: 'button', onclick: async () => { if (!(await confirmBox({ title: 'SUPPRIMER LE PROJET', message: 'Le projet ira dans la corbeille. Ses riffs sont conservés.', confirmLabel: 'SUPPRIMER' }))) return; save.dispose(); await db.trash('projects', id); toast('Projet placé dans la corbeille.', { action: { label: 'ANNULER', run: async () => { await db.untrash('projects', id); go(`/vault/project/${id}`); } } }); go('/vault'); } }, 'SUPPRIMER LE PROJET')));
  return { node, title: untitled(p, 'Projet'), cleanup: () => save.dispose() };
}

export function registerVault() {
  route('/vault', () => 'vault', listView);
  route('/vault/riff/:id', () => 'vault', riffView);
  route('/vault/project/:id', () => 'vault', projectView);
  registerSong();
}
