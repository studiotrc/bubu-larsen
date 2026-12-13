// Générateur de riffs (onglet du RIFF LAB) : produit une vraie TAB à écouter, régénérer (graine) et envoyer au VAULT.
import { h } from '../lib/dom.js';
import * as db from '../lib/db.js';
import { go } from '../router.js';
import { section, field, selectEl, toast } from '../ui/common.js';
import { generateRiff, RIFF_STYLES, INTENSITIES } from '../tab/riffgen.js';
import { toText, toMidi } from '../tab/export.js';
import { noteEvents, renderEvents } from '../tab/events.js';
import { SCALES, TUNINGS, NOTE_SHARP } from '../audio/theory.js';
import { playFloat, stopSynth } from '../audio/synth.js';
import { newRiff } from './vault.js';
import { saveFile } from '../lib/platform.js';

const SR = 44100;
export async function riffGenTool() {
  const S = { style: 'crust', root: 4, scale: 'minor', tuning: 'dropD', bars: 4, seed: Math.floor(Math.random() * 99999) + 1, intensity: 'normal', bpm: '' };
  const out = h('div', { class: 'stack' });
  let tab = null;
  const info = h('p', { class: 'muted' });
  const gen = () => {
    try { tab = generateRiff({ ...S, tempo: S.bpm ? Number(S.bpm) : null }); } catch (e) { out.replaceChildren(h('p', { class: 'note' }, 'Génération impossible : ' + e.message)); tab = null; return; }
    out.replaceChildren(h('pre', { class: 'tabbox', style: { overflowX: 'auto', whiteSpace: 'pre', margin: 0 }, 'aria-label': 'Tablature générée' }, toText(tab, { width: 72, header: false })));
    info.textContent = `${RIFF_STYLES.find((x) => x.id === S.style).hint} · ${tab.tempo} BPM · graine ${S.seed}`;
  };
  const play = () => {
    if (!tab) return;
    stopSynth();
    const { events, total } = noteEvents(tab);
    // deux passages pour entendre la boucle
    playFloat(renderEvents(events, SR, { instrument: 'heavy', length: total, wrap: true, tail: 0.6 }), SR);
  };
  const upd = (k, conv = (v) => v) => (e) => { S[k] = conv(e.target.value); gen(); };
  const seedIn = h('input', { type: 'number', min: 1, max: 999999, value: S.seed, 'aria-label': 'Graine', style: { width: '120px' }, onchange: (e) => { S.seed = Math.max(1, Number(e.target.value) || 1); gen(); } });
  const controls = h('div', { class: 'form-grid', style: { '--cols': 4 } },
    field('STYLE', selectEl(RIFF_STYLES.map((s) => [s.id, s.label]), S.style, { onchange: upd('style') })),
    field('TONIQUE', selectEl(NOTE_SHARP.map((n, i) => [String(i), n]), String(S.root), { onchange: upd('root', Number) })),
    field('GAMME', selectEl(Object.entries(SCALES).map(([k, v]) => [k, v.label]), S.scale, { onchange: upd('scale') })),
    field('ACCORDAGE', selectEl(TUNINGS.map((t) => [t.id, t.label]), S.tuning, { onchange: upd('tuning') })),
    field('MESURES', selectEl([['2', '2'], ['4', '4'], ['8', '8']], String(S.bars), { onchange: upd('bars', Number) })),
    field('DENSITÉ', selectEl(INTENSITIES.map((i) => [i, i.toUpperCase()]), S.intensity, { onchange: upd('intensity') })),
    field('TEMPO (VIDE = DU STYLE)', h('input', { type: 'number', min: 40, max: 300, value: S.bpm, placeholder: 'auto', 'aria-label': 'Tempo', oninput: (e) => { S.bpm = e.target.value; }, onchange: gen })),
    field('GRAINE', seedIn));
  const reroll = () => { S.seed = Math.floor(Math.random() * 99999) + 1; seedIn.value = S.seed; gen(); };
  const toVault = async () => {
    if (!tab) return;
    stopSynth();
    const r = await newRiff({ title: tab.title, tuning: S.tuning, bpm: tab.tempo, keyRoot: S.root, keyScale: S.scale, tags: ['généré'] });
    const rec = await db.save('tabs', { riffId: r.id, title: tab.title, data: tab });
    await db.patch('riffs', r.id, { tabId: rec.id });
    toast('Riff envoyé dans le VAULT.');
    go(`/vault/riff/${r.id}`);
  };
  const midi = () => { if (tab) saveFile(new Blob([toMidi(tab).bytes], { type: 'audio/midi' }), `${tab.title.replace(/[^A-Za-z0-9 _-]/g, '') || 'riff'}.mid`); };
  const node = h('div', { class: 'stack', style: { gap: '26px' } },
    controls,
    section('RIFF', h('div', { class: 'stack' },
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn btn--solid', type: 'button', onclick: reroll }, 'NOUVEAU RIFF'),
        h('button', { class: 'btn', type: 'button', onclick: play }, '▶ ÉCOUTER'),
        h('button', { class: 'btn', type: 'button', onclick: stopSynth }, '■ STOP'),
        h('button', { class: 'btn', type: 'button', onclick: toVault }, 'ENVOYER AU VAULT'),
        h('button', { class: 'btn btn--sm', type: 'button', onclick: midi }, 'EXPORT MIDI')),
      info, out)));
  gen();
  return node;
}
