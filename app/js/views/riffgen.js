// CRÉATEUR DE RIFFS (Riff Lab › RIFFS) : choisir un style, tirer un riff, l'écouter, le garder. Aucune théorie requise :
// le riff part de la corde grave à vide de l'accordage, la « couleur » remplace le nom de gamme. Le reste est dans AFFINER.
import { h } from '../lib/dom.js';
import * as db from '../lib/db.js';
import { go } from '../router.js';
import { field, selectEl, toast } from '../ui/common.js';
import { generateRiff, RIFF_STYLES, INTENSITIES } from '../tab/riffgen.js';
import { toText, toMidi } from '../tab/export.js';
import { noteEvents, renderEvents } from '../tab/events.js';
import { TUNINGS, NOTE_SHARP, tuningById } from '../audio/theory.js';
import { playFloat, stopSynth } from '../audio/synth.js';
import { newRiff } from './vault.js';
import { saveFile } from '../lib/platform.js';

const SR = 44100;
// Couleurs = gammes nommées par ce qu'elles font entendre.
const COLORS = [['minor', 'SOMBRE'], ['phrygian', 'MENAÇANT'], ['phrygianDominant', 'ORIENTAL'], ['bluesMinor', 'CRADE'], ['locrian', 'MALADE']];
const LENGTHS = [[2, 'COURT'], [4, 'MOYEN'], [8, 'LONG']];
const lowString = (tuning) => NOTE_SHARP.indexOf(tuningById(tuning).strings[0].replace(/-?\d+$/, ''));

export async function riffGenTool() {
  const S = { style: 'crust', scale: 'minor', tuning: 'dropD', bars: 4, seed: Math.floor(Math.random() * 99999) + 1, intensity: 'normal', bpm: '', root: null };
  const rootOf = () => (S.root == null ? lowString(S.tuning) : S.root);
  let tab = null, playing = false, endTimer = 0;
  const out = h('div', { class: 'riffgen__tab' });
  const info = h('p', { class: 'riffgen__info' });

  const playBtn = h('button', { class: 'btn btn--big', type: 'button', onclick: () => (playing ? stop() : play()) }, '▶ ÉCOUTER');
  const setPlaying = (v) => { playing = v; playBtn.textContent = v ? '■ STOP' : '▶ ÉCOUTER'; playBtn.setAttribute('aria-pressed', String(v)); };
  function stop() { clearTimeout(endTimer); stopSynth(); setPlaying(false); }
  function play() {
    if (!tab) return;
    const { events, total } = noteEvents(tab);
    const buf = renderEvents(events, SR, { instrument: 'heavy', length: total, wrap: true, tail: 0.6 });
    playFloat(buf, SR); setPlaying(true);
    clearTimeout(endTimer); endTimer = setTimeout(() => setPlaying(false), (buf.length / SR) * 1000 + 100);
  }
  function gen() {
    try { tab = generateRiff({ ...S, root: rootOf(), tempo: S.bpm ? Number(S.bpm) : null }); } catch (e) { out.replaceChildren(h('p', { class: 'note' }, 'Génération impossible : ' + e.message)); tab = null; return; }
    out.replaceChildren(h('pre', { class: 'tabbox', style: { overflowX: 'auto', whiteSpace: 'pre', margin: 0 }, 'aria-label': 'Tablature générée' }, toText(tab, { width: 72, header: false })));
    const st = RIFF_STYLES.find((x) => x.id === S.style);
    info.textContent = `${st.hint} ${tab.tempo} BPM · ${tuningById(S.tuning).label}.`;
    if (playing) play(); // on entend tout de suite le nouveau riff
  }

  // Sélecteur à pastilles : une valeur, toujours visible, un clic.
  const chips = (label, opts, key, { big = false, conv = (v) => v } = {}) => {
    const row = h('div', { class: `chips riffgen__chips${big ? ' riffgen__chips--big' : ''}`, role: 'radiogroup', 'aria-label': label },
      opts.map(([v, l, title]) => h('button', { class: `btn ${big ? 'chip--big' : 'btn--sm'}`, type: 'button', role: 'radio', title: title || null, 'aria-checked': String(String(S[key]) === String(v)),
        onclick: (e) => { S[key] = conv(v); [...row.children].forEach((b) => b.setAttribute('aria-checked', String(b === e.currentTarget))); gen(); } }, l)));
    return h('div', { class: 'riffgen__opt' }, h('span', { class: 'label' }, label), row);
  };
  const reroll = () => { S.seed = Math.floor(Math.random() * 99999) + 1; seedIn.value = S.seed; gen(); };
  const keep = async () => {
    if (!tab) return;
    stop();
    const r = await newRiff({ title: tab.title, tuning: S.tuning, bpm: tab.tempo, keyRoot: rootOf(), keyScale: S.scale, tags: ['généré'] });
    const rec = await db.save('tabs', { riffId: r.id, title: tab.title, data: tab });
    await db.patch('riffs', r.id, { tabId: rec.id });
    toast('Riff gardé dans MES RIFFS.');
    go(`/vault/riff/${r.id}`);
  };
  const midi = () => { if (tab) saveFile(new Blob([toMidi(tab).bytes], { type: 'audio/midi' }), `${tab.title.replace(/[^A-Za-z0-9 _-]/g, '') || 'riff'}.mid`); };

  const seedIn = h('input', { type: 'number', min: 1, max: 999999, value: S.seed, 'aria-label': 'Graine', onchange: (e) => { S.seed = Math.max(1, Number(e.target.value) || 1); gen(); } });
  const tuningSel = selectEl(TUNINGS.map((t) => [t.id, t.label]), S.tuning, { 'aria-label': 'Accordage', onchange: (e) => { S.tuning = e.target.value; gen(); } });
  const affiner = h('details', { class: 'drawer riffgen__more' }, h('summary', null, 'AFFINER'),
    h('div', { class: 'form-grid', style: { '--cols': 4 } },
      field('NOTE DE DÉPART', selectEl([['', 'corde grave à vide'], ...NOTE_SHARP.map((n, i) => [String(i), n])], '', { onchange: (e) => { S.root = e.target.value === '' ? null : Number(e.target.value); gen(); } })),
      field('TEMPO (VIDE = DU STYLE)', h('input', { type: 'number', min: 40, max: 300, value: S.bpm, placeholder: 'auto', 'aria-label': 'Tempo', oninput: (e) => { S.bpm = e.target.value; }, onchange: gen })),
      field('GRAINE', seedIn),
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'FICHIER'), h('button', { class: 'btn btn--sm', type: 'button', onclick: midi }, 'EXPORT MIDI'))),
    h('p', { class: 'muted', style: { fontSize: '14px' } }, 'La graine est le numéro du riff : la même graine redonne le même riff.'));

  const node = h('div', { class: 'riffgen stack', style: { gap: '22px' } },
    chips('STYLE', RIFF_STYLES.map((s) => [s.id, s.label, s.hint]), 'style', { big: true }),
    h('div', { class: 'riffgen__row' },
      chips('COULEUR', COLORS, 'scale'),
      h('div', { class: 'riffgen__opt' }, h('span', { class: 'label' }, 'ACCORDAGE'), tuningSel),
      chips('LONGUEUR', LENGTHS, 'bars', { conv: Number }),
      chips('DENSITÉ', INTENSITIES.map((i) => [i, i.toUpperCase()]), 'intensity')),
    h('div', { class: 'riffgen__stage' },
      h('div', { class: 'riffgen__actions' },
        h('button', { class: 'btn btn--solid btn--big', type: 'button', onclick: reroll }, 'NOUVEAU RIFF'),
        playBtn,
        h('button', { class: 'btn btn--big', type: 'button', onclick: keep }, 'GARDER CE RIFF')),
      info, out),
    affiner);
  gen();
  return node;
}
