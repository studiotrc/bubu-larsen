// 02 — RIFF LAB : expérimentation harmonique et sonore (outil harmonique, comparaison A/B, analyse, journal).
import { h, fmtDate, fmtTime, fmtDur } from '../lib/dom.js';
import * as db from '../lib/db.js';
import { route, go, currentQuery } from '../router.js';
import { SPACES, emptyExperiment, TYPE_LABEL, untitled, spaceLabel } from '../lib/models.js';
import { pageHead, section, ledger, ledgerRow, empty, field, selectEl, toast, confirmBox, promptBox } from '../ui/common.js';
import { autosaver } from '../ui/autosave.js';
import { takesPanel, storeTake } from '../ui/takes.js';
import { audioPlayer, stopAllPlayers } from '../ui/waveform.js';
import { analysisBody, analyseBlob, spectrumBars } from '../ui/analysisView.js';
import { fretboard, pluckMidi } from '../ui/fretboard.js';
import { pickFile } from '../lib/platform.js';
import { newRiff } from './vault.js';
import {
  SCALES, TUNINGS, NOTE_SHARP, scaleNotes, scalePcs, diatonicChords, parseProgression, powerChordShape, tuningMidis, chordVoicing,
  suggestMoves, prefersFlat, noteName, transposeChordName, tuningById,
} from '../audio/theory.js';
import { renderProgression, renderChord, playFloat, stopSynth } from '../audio/synth.js';
import { fmtDb } from '../lib/dom.js';
import { noiseTool } from './noise.js';
import { riffGenTool } from './riffgen.js';
import { forensicsTool } from './forensics.js';
import { liveTool } from './live.js';

// Riff Lab : trois créateurs au premier plan, les outils d'écoute et de théorie rangés à part.
const CREATORS = [['riffs', 'RIFFS', 'Un riff jouable, avec sa TAB, en un geste.'], ['noise', 'SON', 'Du bruit à la nappe : joue, tourne les macros.'], ['pedals', 'PÉDALES', 'Un pédalier tiré au sort, prêt à jouer.']];
const TOOLS = [
  ['harmonic', 'HARMONIE', 'Une gamme sur le manche, ses accords, les mouvements possibles.'],
  ['analysis', 'ANALYSE', 'Une prise : tempo, tonalité, accords et spectre.'],
  ['ab', 'COMPARER A/B', 'Deux prises côte à côte, l’écart mesuré.'],
  ['forensics', 'FORENSICS', 'Une prise au microscope : attaques, harmoniques, résonances, bruit.'],
  ['live', 'LIVE', 'Accordeur, niveaux et tempo en direct.'],
  ['journal', 'JOURNAL', 'Tes expériences sauvées.'],
];
const TABS = [...CREATORS, ...TOOLS];
const isCreator = (t) => CREATORS.some(([k]) => k === t);
const SCALE_OPTIONS = Object.entries(SCALES).map(([k, v]) => [k, v.label]);
const TUNING_OPTIONS = TUNINGS.map((t) => [t.id, t.label]);
const ROOT_OPTIONS = NOTE_SHARP.map((n, i) => [String(i), n]);
const SR = 44100;

// ---------- Prises disponibles (sélecteurs) ----------
async function audioTakes() {
  return (await db.getAll('blobs')).filter((b) => b.kind === 'audio').sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}
function takePicker(label, initial, onPick) {
  const sel = h('select', { 'aria-label': label });
  const fill = async (value) => {
    const takes = await audioTakes();
    sel.replaceChildren(h('option', { value: '' }, '— choisir une prise —'), ...takes.map((t) => h('option', { value: t.id }, `${t.name || 'Prise'} · ${fmtDate(t.createdAt)} · ${fmtDur(t.duration)}`)));
    sel.value = takes.some((t) => t.id === value) ? value : '';
  };
  fill(initial);
  sel.onchange = () => onPick(sel.value || null);
  const imp = h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => {
    const f = await pickFile('audio/*,.wav,.mp3,.m4a,.aac,.ogg,.flac,.webm');
    if (!f) return;
    const rec = await storeTake(f, { name: f.name.replace(/\.[^.]+$/, ''), meta: { source: 'import' } });
    await fill(rec.id); onPick(rec.id);
  } }, 'IMPORTER');
  return { node: h('div', { class: 'stack', style: { gap: '8px' } }, h('div', { class: 'label' }, label), sel, imp), get: () => sel.value || null, set: (v) => fill(v) };
}

// ---------- Outil harmonique ----------
async function harmonicTool(seed, setSaver) {
  const S = { root: 9, scale: 'minor', tuning: 'standard', size: 2, chords: '', bpm: 80, labels: true, dist: false };
  Object.assign(S, seed || {});
  const root = h('div', { class: 'stack', style: { gap: '26px' } });
  const out = h('div', { class: 'stack', style: { gap: '26px' } });

  const selRoot = selectEl(ROOT_OPTIONS, String(S.root), { onchange: (e) => { S.root = Number(e.target.value); draw(); } });
  const selScale = selectEl(SCALE_OPTIONS, S.scale, { onchange: (e) => { S.scale = e.target.value; draw(); } });
  const selTuning = selectEl(TUNING_OPTIONS, S.tuning, { onchange: (e) => { S.tuning = e.target.value; draw(); } });
  const selSize = selectEl([['2', 'Power chords'], ['3', 'Triades'], ['4', 'Septièmes']], String(S.size), { onchange: (e) => { S.size = Number(e.target.value); draw(); } });
  const inChords = h('input', { type: 'text', value: S.chords, placeholder: 'ex. A5 F5 G5 A5   ou   Am - F - G - Am', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': 'Progression', oninput: (e) => { S.chords = e.target.value; drawProg(); } });
  const inBpm = h('input', { type: 'number', min: 30, max: 300, value: S.bpm, 'aria-label': 'Tempo', style: { width: '110px' }, oninput: (e) => { S.bpm = Number(e.target.value) || 80; } });

  const addChord = (name) => { inChords.value = `${inChords.value.trim()} ${name}`.trim(); S.chords = inChords.value; drawProg(); };
  const playOne = (c, drive = 1) => {
    stopSynth();
    const mid = chordVoicing(tuningMidis(S.tuning), c.ints, c.rootPc);
    playFloat(renderChord(mid, SR, { seconds: 2.2, drive }), SR);
  };

  const progBox = h('div', { class: 'stack' });
  const movesBox = h('div', { class: 'stack' });
  function drawProg() {
    progBox.replaceChildren(); movesBox.replaceChildren();
    const { chords, unknown } = parseProgression(S.chords);
    const flat = prefersFlat(S.root, S.scale);
    if (unknown.length) progBox.append(h('p', { class: 'note' }, `Non reconnu : ${unknown.join(', ')}`));
    if (chords.length) {
      const set = new Set(scalePcs(S.root, S.scale));
      progBox.append(h('div', { class: 'chordchips' }, chords.map((c) => {
        const inKey = c.pcs.every((p) => set.has(p));
        return h('button', { class: 'chordchip', type: 'button', title: inKey ? 'Dans la gamme' : 'Contient des notes hors gamme', onclick: () => playOne(c, S.dist ? 4 : 1) },
          h('b', null, c.name), h('small', null, `power ${powerChordShape(tuningMidis(S.tuning), c.rootPc).label}`), h('small', null, inKey ? 'dans la gamme' : 'hors gamme'));
      })));
      progBox.append(h('div', { class: 'btn-row' },
        h('button', { class: 'btn btn--sm btn--solid', type: 'button', onclick: () => { stopSynth(); playFloat(renderProgression(chords.map((c) => ({ ...c, beats: 4 })), { tuning: S.tuning, bpm: S.bpm, sr: SR, drive: S.dist ? 4 : 1 }), SR); } }, '▶ ÉCOUTER'),
        h('button', { class: 'btn btn--sm', type: 'button', onclick: stopSynth }, '■ STOP'),
        h('button', { class: 'btn btn--sm', type: 'button', 'aria-pressed': String(S.dist), onclick: (e) => { S.dist = !S.dist; e.currentTarget.setAttribute('aria-pressed', String(S.dist)); } }, 'SATURÉ'),
        h('button', { class: 'btn btn--sm', type: 'button', onclick: () => { inChords.value = ''; S.chords = ''; drawProg(); } }, 'EFFACER'),
        h('button', { class: 'btn btn--sm', type: 'button', onclick: () => { inChords.value = chords.map((c) => transposeChordName(c.name, 1, flat)).join(' '); S.chords = inChords.value; drawProg(); } }, '+1'),
        h('button', { class: 'btn btn--sm', type: 'button', onclick: () => { inChords.value = chords.map((c) => transposeChordName(c.name, -1, flat)).join(' '); S.chords = inChords.value; drawProg(); } }, '−1')));
    }
    const last = chords.at(-1);
    const from = last ? last.rootPc : S.root;
    const moves = suggestMoves(S.root, S.scale, from);
    movesBox.append(
      h('p', { class: 'muted', style: { fontSize: '15px' } }, `Depuis ${last ? last.name : noteName(S.root, prefersFlat(S.root, S.scale)) + '5'} : intervalles possibles en power chords. En clair : dans la gamme ; en italique : hors gamme (couleur chromatique).`),
      h('div', { class: 'moves' }, moves.map((m) => h('button', { class: `move${m.inScale ? '' : ' move--out'}${m.isTonic ? ' move--tonic' : ''}`, type: 'button', onclick: () => { addChord(m.chord); playOne({ ints: [0, 7], rootPc: m.rootPc }); } },
        h('b', null, m.chord), h('small', null, `${m.intervalName}${m.isTonic ? ' · retour tonique' : ''}`), m.note ? h('small', { class: 'muted' }, m.note) : ''))));
  }

  function draw() {
    out.replaceChildren();
    const flat = prefersFlat(S.root, S.scale);
    const pcs = new Set(scalePcs(S.root, S.scale));
    const notes = scaleNotes(S.root, S.scale);
    out.append(
      section(`${notes[0]} — ${SCALES[S.scale].label.toUpperCase()}`, h('div', { class: 'stack' },
        h('div', { class: 'display h2', style: { letterSpacing: '0.06em' } }, notes.join('  ')),
        h('div', { class: 'fbwrap' }, fretboard({ tuning: S.tuning, pcs, rootPc: S.root, flat, frets: 15, labels: S.labels ? 'note' : 'none', onNote: (m) => pluckMidi(m) })),
        h('div', { class: 'btn-row' }, h('button', { class: 'btn btn--sm', type: 'button', 'aria-pressed': String(S.labels), onclick: (e) => { S.labels = !S.labels; e.currentTarget.setAttribute('aria-pressed', String(S.labels)); draw(); } }, 'NOMS DES NOTES'), h('span', { class: 'muted', style: { fontSize: '15px' } }, 'Tonique en plein. Touche une note pour l’entendre.')))));
    const dia = S.size === 2
      ? diatonicChords(S.root, S.scale, 3).map((c) => ({ ...c, name: `${c.name.slice(0, c.name.length - c.quality.length)}5`, ints: [0, 7], quality: '5' }))
      : diatonicChords(S.root, S.scale, S.size);
    out.append(section('ACCORDS DE LA GAMME', dia.length
      ? h('div', { class: 'stack' }, h('div', { class: 'degree' }, dia.map((c) => h('button', { type: 'button', 'aria-label': `${c.numeral} ${c.name}`, onclick: () => { playOne(c); addChord(c.name); } }, h('span', { class: 'rn' }, c.numeral), h('b', null, c.name), h('small', null, `degré ${c.degree}`)))),
        h('p', { class: 'muted', style: { fontSize: '15px' } }, 'Touche un degré : l’accord s’écoute et s’ajoute à la progression.'))
      : empty('GAMME NON HEPTATONIQUE', 'Cette gamme n’a pas 7 degrés : pas d’accords diatoniques. Utilise les mouvements en power chords ci-dessous.')));
    out.append(section('PROGRESSION', h('div', { class: 'stack' }, h('div', { class: 'row', style: { alignItems: 'flex-end' } }, h('div', { class: 'field', style: { flex: '1 1 320px' } }, h('label', { for: 'lab-prog' }, 'ACCORDS'), Object.assign(inChords, { id: 'lab-prog' })), h('div', { class: 'field' }, h('label', { for: 'lab-bpm' }, 'BPM'), Object.assign(inBpm, { id: 'lab-bpm' }))), progBox)));
    out.append(section('MOUVEMENTS POSSIBLES', movesBox));
    drawProg();
  }

  root.append(h('div', { class: 'form-grid', style: { '--cols': 4 } }, field('TONIQUE', selRoot), field('GAMME / MODE', selScale), field('ACCORDAGE', selTuning), field('ACCORDS', selSize)), out,
    section('CONSERVER', h('div', { class: 'btn-row' },
      h('button', { class: 'btn btn--solid', type: 'button', onclick: async () => {
        const title = await promptBox({ title: 'SAUVER L’EXPÉRIENCE', label: 'TITRE', value: `${NOTE_SHARP[S.root]} ${SCALES[S.scale].label}`, confirmLabel: 'SAUVER' });
        if (!title) return;
        const rec = await db.save('experiments', emptyExperiment({ title, type: 'harmonic', riffId: S.riffId || null, payload: { root: S.root, scale: S.scale, tuning: S.tuning, size: S.size, chords: S.chords, bpm: S.bpm } }));
        toast('Expérience enregistrée dans le journal.', { action: { label: 'OUVRIR', run: () => go(`/lab/x/${rec.id}`) } });
      } }, 'SAUVER DANS LE JOURNAL'),
      h('button', { class: 'btn', type: 'button', onclick: async () => {
        const r = await newRiff({ title: 'RIFF DEPUIS LE LAB', tuning: S.tuning, chords: S.chords, bpm: S.bpm, keyRoot: S.root, keyScale: S.scale });
        go(`/vault/riff/${r.id}`);
      } }, 'ENVOYER VERS UN NOUVEAU RIFF'))));
  draw();
  return root;
}

// ---------- Comparaison A/B ----------
function describeDiff(a, b) {
  const rows = a.freqs.map((f, i) => ({ f, d: b.rel[i] - a.rel[i] })).filter((x) => Math.abs(x.d) >= 2.5).sort((x, y) => Math.abs(y.d) - Math.abs(x.d)).slice(0, 4);
  const hz = (f) => (f >= 1000 ? `${(f / 1000).toFixed(f >= 10000 ? 0 : 1)} kHz` : `${Math.round(f)} Hz`);
  return rows.map((r) => `${r.d > 0 ? 'B plus présent' : 'A plus présent'} autour de ${hz(r.f)} (${Math.abs(r.d).toFixed(1)} dB)`);
}

async function abTool(seed) {
  const S = { a: seed?.a || null, b: seed?.b || null };
  const root = h('div', { class: 'stack', style: { gap: '26px' } });
  const result = h('div', { class: 'stack', style: { gap: '26px' } });
  const pA = takePicker('PRISE A', S.a, (v) => { S.a = v; run(); });
  const pB = takePicker('PRISE B', S.b, (v) => { S.b = v; run(); });

  async function run() {
    result.replaceChildren();
    if (!S.a || !S.b) { result.append(empty('CHOISIS DEUX PRISES', 'Compare deux réglages, deux micros, deux pédales : enregistre ou importe une prise pour A, une pour B.')); return; }
    if (S.a === S.b) { result.append(h('p', { class: 'note' }, 'A et B sont la même prise.')); }
    result.append(h('p', null, 'Analyse en cours…'));
    let A, B;
    try { [A, B] = await Promise.all([analyseBlob(S.a), analyseBlob(S.b)]); } catch (e) { result.replaceChildren(h('p', { class: 'note' }, `Analyse impossible : ${e.message}`)); return; }
    const a = A.res, b = B.res;
    const row = (label, va, vb, fmt, thr) => { const diff = va != null && vb != null && Math.abs(va - vb) >= thr; return h('tr', { class: diff ? 'diff' : '' }, h('td', null, label), h('td', null, va == null ? '—' : fmt(va)), h('td', null, vb == null ? '—' : fmt(vb)), h('td', null, diff ? `${vb - va > 0 ? '+' : '−'}${fmt(Math.abs(vb - va))}` : '≈')); };
    const keyName = (r) => r.key.key?.name || '—';
    const notes = describeDiff(a.spectrum, b.spectrum);
    result.replaceChildren(
      section('ÉCOUTE', h('div', { class: 'stack' },
        h('div', { class: 'ab' }, h('div', null, h('div', { class: 'kicker', style: { marginBottom: '6px' } }, `A — ${A.rec.name || 'Prise'}`), audioPlayer(S.a)), h('div', null, h('div', { class: 'kicker', style: { marginBottom: '6px' } }, `B — ${B.rec.name || 'Prise'}`), audioPlayer(S.b))),
        h('p', { class: 'muted', style: { fontSize: '15px' } }, 'Pour une comparaison honnête : même niveau d’écoute, même phrase jouée. Un son plus fort paraît toujours « meilleur ».'))),
      section('MESURES', h('div', { style: { overflowX: 'auto' } }, h('table', { class: 'data' }, h('thead', null, h('tr', null, ['', 'A', 'B', 'ÉCART'].map((t) => h('th', null, t)))), h('tbody', null,
        row('Crête', a.levels.peakDb, b.levels.peakDb, (v) => `${v.toFixed(1)} dB`, 1.5),
        row('RMS (niveau moyen)', a.levels.rmsDb, b.levels.rmsDb, (v) => `${v.toFixed(1)} dB`, 1.5),
        row('Facteur de crête', a.levels.crestDb, b.levels.crestDb, (v) => `${v.toFixed(1)} dB`, 1.5),
        row('Centroïde spectral', a.spectrum.centroid, b.spectrum.centroid, (v) => `${Math.round(v)} Hz`, 150),
        row('Tempo ~', a.tempo.bpm, b.tempo.bpm, (v) => `${v} BPM`, 3),
        h('tr', { class: keyName(a) !== keyName(b) ? 'diff' : '' }, h('td', null, 'Tonalité ~'), h('td', null, keyName(a)), h('td', null, keyName(b)), h('td', null, keyName(a) === keyName(b) ? '≈' : '≠')),
        h('tr', null, h('td', null, 'Écrêtage'), h('td', null, String(a.levels.clips)), h('td', null, String(b.levels.clips)), h('td', null, '')))))),
      section('SPECTRE', h('div', { class: 'ab' }, h('div', null, h('div', { class: 'kicker', style: { marginBottom: '6px' } }, 'A'), spectrumBars(a.spectrum)), h('div', null, h('div', { class: 'kicker', style: { marginBottom: '6px' } }, 'B'), spectrumBars(b.spectrum)))),
      section('DIFFÉRENCES', notes.length ? h('ul', { class: 'stack', style: { margin: 0, paddingLeft: '20px' } }, notes.map((n) => h('li', null, n))) : h('p', null, 'Les deux spectres sont très proches (écarts inférieurs à 2,5 dB par bande).')),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn btn--solid', type: 'button', onclick: async () => {
        const title = await promptBox({ title: 'SAUVER LA COMPARAISON', label: 'TITRE', value: `${A.rec.name || 'A'} vs ${B.rec.name || 'B'}`, confirmLabel: 'SAUVER' });
        if (!title) return;
        const rec = await db.save('experiments', emptyExperiment({ title, type: 'ab', payload: { a: S.a, b: S.b } }));
        toast('Comparaison enregistrée dans le journal.', { action: { label: 'OUVRIR', run: () => go(`/lab/x/${rec.id}`) } });
      } }, 'SAUVER DANS LE JOURNAL')));
  }
  root.append(h('div', { class: 'ab' }, pA.node, pB.node), result);
  await run();
  return root;
}

// ---------- Analyse d'une prise ----------
async function analysisTool(seed) {
  const S = { id: seed?.blobId || null };
  const out = h('div', { class: 'stack' });
  const picker = takePicker('PRISE À ANALYSER', S.id, (v) => { S.id = v; run(); });
  async function run() {
    out.replaceChildren();
    if (!S.id) { out.append(empty('CHOISIS UNE PRISE', 'Niveaux, spectre, tempo et tonalité indicatifs. Importe un bounce de Logic ou enregistre au micro.')); return; }
    out.append(h('p', null, 'Analyse en cours…'));
    try {
      const { rec, res } = await analyseBlob(S.id);
      out.replaceChildren(h('div', { class: 'stack' }, audioPlayer(S.id), analysisBody(res),
        h('div', { class: 'btn-row' }, h('button', { class: 'btn btn--solid', type: 'button', onclick: async () => {
          const title = await promptBox({ title: 'SAUVER L’ANALYSE', label: 'TITRE', value: `Analyse — ${rec.name || 'prise'}`, confirmLabel: 'SAUVER' });
          if (!title) return;
          const e = await db.save('experiments', emptyExperiment({ title, type: 'analysis', payload: { blobId: S.id } }));
          toast('Analyse enregistrée dans le journal.', { action: { label: 'OUVRIR', run: () => go(`/lab/x/${e.id}`) } });
        } }, 'SAUVER DANS LE JOURNAL'))));
    } catch (e) { out.replaceChildren(h('p', { class: 'note' }, `Analyse impossible : ${e.message}`)); }
  }
  const root = h('div', { class: 'stack', style: { gap: '24px' } }, picker.node, out);
  await run();
  return root;
}

// ---------- Journal ----------
async function journalTool() {
  const list = (await db.getAll('experiments')).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return list.length
    ? ledger(list.map((e) => ledgerRow({ href: `#/lab/x/${e.id}`, title: untitled(e), star: e.favorite, meta: `${TYPE_LABEL[e.type] || e.type}${e.space ? ' · ' + spaceLabel(e.space) : ''} · ${fmtDate(e.updatedAt)}` })))
    : empty('JOURNAL VIDE', 'Sauve ici tes expériences : progressions, comparaisons de prises, analyses.');
}

// ---------- Page ----------
function creatorTabs(tab) {
  return h('nav', { class: 'creators', 'aria-label': 'Créateurs' }, CREATORS.map(([k, label, d], i) => h('a', { class: 'creator', href: `#/lab/${k}`, 'aria-current': k === tab ? 'page' : null },
    h('span', { class: 'creator__n' }, String(i + 1).padStart(2, '0')), h('span', { class: 'display creator__t' }, label), h('span', { class: 'creator__d' }, d))));
}
function toolsHub() {
  return h('div', { class: 'stack', style: { gap: '18px' } },
    h('p', { class: 'lede' }, 'Pour écouter, mesurer, comprendre. Rien d’obligatoire : les créateurs suffisent pour jouer.'),
    h('div', { class: 'toolgrid' }, TOOLS.map(([k, label, d]) => h('a', { class: 'toolcard', href: `#/lab/${k}` }, h('span', { class: 'display toolcard__t' }, label), h('span', { class: 'toolcard__d' }, d)))));
}
async function labView({ tab = 'riffs' }) {
  if (tab !== 'outils' && !TABS.some(([k]) => k === tab)) tab = 'riffs';
  const q = currentQuery();
  let seed = null;
  if (tab === 'harmonic' && q.get('riff')) {
    const r = await db.get('riffs', q.get('riff'));
    if (r) seed = { root: r.keyRoot ?? 9, scale: r.keyScale || 'minor', tuning: r.tuning || 'standard', chords: r.chords || '', bpm: r.bpm || 80, riffId: r.id };
  }
  if (q.get('exp')) { const e = await db.get('experiments', q.get('exp')); if (e) seed = e.payload; }
  let extraCleanup = null;
  let body;
  if (tab === 'outils') body = toolsHub();
  else if (tab === 'noise' || tab === 'pedals') { const r = await noiseTool(seed, { focus: tab === 'pedals' ? 'pedals' : 'sound' }); body = r.node; extraCleanup = r.cleanup; }
  else if (tab === 'riffs') { const r = await riffGenTool(); body = r.node; extraCleanup = r.cleanup; }
  else if (tab === 'forensics') { const r = await forensicsTool(seed); body = r.node; extraCleanup = r.cleanup; }
  else if (tab === 'live') { const r = await liveTool(); body = r.node; extraCleanup = r.cleanup; }
  else body = tab === 'harmonic' ? await harmonicTool(seed) : tab === 'ab' ? await abTool(seed) : tab === 'analysis' ? await analysisTool(seed) : await journalTool();
  const tool = TOOLS.find(([k]) => k === tab);
  const head = isCreator(tab) ? creatorTabs(tab)
    : h('div', { class: 'stack', style: { gap: '6px', marginBottom: '22px' } },
      h('div', { class: 'crumb' }, h('a', { href: '#/lab/outils' }, 'OUTILS'), tool ? ` / ${tool[1]}` : ''),
      tool ? h('p', { class: 'lede' }, tool[2]) : '');
  const node = h('div', null, pageHead({ num: '02', title: 'Riff Lab', subtitle: tab === 'outils' || tool ? 'Outils d’écoute et de théorie' : 'Créer : riffs, son, pédales' }), head, body);
  return { node, title: tool ? tool[1] : 'Riff Lab', cleanup: () => { stopSynth(); stopAllPlayers(); extraCleanup?.(); } };
}

// ---------- Fiche d'expérience ----------
async function experimentView({ id }) {
  const e = await db.get('experiments', id);
  if (!e || e.deletedAt) return h('div', { class: 'empty' }, h('b', null, 'EXPÉRIENCE INTROUVABLE'), h('a', { class: 'btn', href: '#/lab/journal' }, 'Retour au journal'));
  const riffs = await db.getAll('riffs');
  const I = {
    title: h('input', { class: 'titleinput', type: 'text', value: e.title, 'aria-label': 'Titre' }),
    space: selectEl([['', '— aucun —'], ...Object.values(SPACES).map((s) => [s.id, s.label])], e.space || ''),
    riff: selectEl([['', '— aucun —'], ...riffs.map((r) => [r.id, untitled(r)])], e.riffId || ''),
    notes: h('textarea', { 'aria-label': 'Notes', placeholder: 'Ce que tu as entendu, ce que tu retiens…' }, e.notes || ''),
  };
  const save = autosaver('experiments', id, () => ({ title: I.title.value.trim(), space: I.space.value || null, riffId: I.riff.value || null, notes: I.notes.value }));
  for (const el of Object.values(I)) { el.addEventListener('input', save.touch); el.addEventListener('change', save.touch); }
  const p = e.payload || {};
  const url = e.type === 'harmonic' ? `#/lab/harmonic?exp=${id}` : e.type === 'noise' ? `#/lab/noise?exp=${id}` : e.type === 'forensics' ? `#/lab/forensics?exp=${id}` : e.type === 'ab' ? `#/lab/ab?exp=${id}` : `#/lab/analysis?exp=${id}`;
  let summary;
  if (e.type === 'harmonic') summary = h('dl', { class: 'kv' }, h('dt', null, 'Gamme'), h('dd', null, `${NOTE_SHARP[p.root]} ${SCALES[p.scale]?.label || ''}`), h('dt', null, 'Accordage'), h('dd', null, tuningById(p.tuning).label), h('dt', null, 'Progression'), h('dd', null, p.chords || '—'), h('dt', null, 'Tempo'), h('dd', null, `${p.bpm || '—'} BPM`));
  else if (e.type === 'forensics') summary = h('dl', { class: 'kv' }, h('dt', null, 'Crête'), h('dd', null, p.summary?.peakDb != null ? `${p.summary.peakDb.toFixed(1)} dB` : '—'), h('dt', null, 'Hauteur'), h('dd', null, p.summary?.f0 ? `${p.summary.f0.toFixed(1)} Hz` : '—'), h('dt', null, 'Attaques'), h('dd', null, String(p.summary?.transients ?? '—')), h('dt', null, 'Résonances (Hz)'), h('dd', null, (p.summary?.resonances || []).join(', ') || '—'));
  else if (e.type === 'noise') summary = h('dl', { class: 'kv' }, h('dt', null, 'Sources'), h('dd', null, (p.state?.sources || []).map((x) => x.type).join(' + ') || '—'), h('dt', null, 'Modules'), h('dd', null, (p.state?.chain || []).map((x) => x.type).join(' → ') || '—'));
  else summary = h('p', { class: 'muted' }, e.type === 'ab' ? 'Comparaison de deux prises.' : 'Analyse d’une prise.');
  const node = h('div', { class: 'stack', style: { gap: '28px' } },
    h('div', null, h('div', { class: 'crumb' }, h('a', { href: '#/lab/journal' }, '02 — RIFF LAB'), ` / ${TYPE_LABEL[e.type] || ''}`), h('div', { class: 'formhead' }, h('div', { style: { flex: '1 1 380px' } }, I.title), save.status)),
    h('div', { class: 'form-grid' }, field('ESPACE', I.space), field('RIFF LIÉ', I.riff)),
    section('CONTENU', h('div', { class: 'stack' }, summary, h('div', { class: 'btn-row' }, h('a', { class: 'btn btn--solid', href: url }, 'ROUVRIR DANS L’OUTIL')))),
    section('PRISES DE CETTE EXPÉRIENCE', takesPanel({ store: 'experiments', id })),
    section('NOTES', I.notes),
    section('ACTIONS', h('button', { class: 'btn', type: 'button', onclick: async () => { if (!(await confirmBox({ title: 'SUPPRIMER L’EXPÉRIENCE', message: 'Elle ira dans la corbeille.', confirmLabel: 'SUPPRIMER' }))) return; save.dispose(); await db.trash('experiments', id); toast('Expérience placée dans la corbeille.', { action: { label: 'ANNULER', run: async () => { await db.untrash('experiments', id); go(`/lab/x/${id}`); } } }); go('/lab/journal'); } }, 'SUPPRIMER')));
  return { node, title: untitled(e, 'Expérience'), cleanup: () => save.dispose() };
}

export function registerLab() {
  route('/lab', () => 'lab:riffs', () => labView({}));
  route('/lab/x/:id', () => 'lab:outils', experimentView);
  route('/lab/:tab', (p) => `lab:${isCreator(p.tab) ? p.tab : 'outils'}`, labView);
}
