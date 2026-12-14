// RIFFS (Riff Lab) : deux gestes, aucune théorie.
//  CRÉER      : un style de MonastR, un accordage, NOUVEAU RIFF. On change l'accord d'une mesure d'un clic (« CASE 5 » = case 5
//               sur la corde grave). Le riff sonne avec la pédale du style (RAT, BIG MUFF, FUZZ WAR, CARBON COPY).
//  JOUE → TAB : un décompte, il joue, BUBU écrit la tablature. Les notes douteuses sont signalées, la prise est gardée avec.
import { h } from '../lib/dom.js';
import * as db from '../lib/db.js';
import { go } from '../router.js';
import { field, selectEl, toast } from '../ui/common.js';
import { generateRiff, planRiff, chordChoices, styleById, RIFF_STYLES, RIFF_TUNINGS } from '../tab/riffgen.js';
import { transcribe } from '../tab/transcribe.js';
import { toText, toMidi } from '../tab/export.js';
import { noteEvents, renderEvents } from '../tab/events.js';
import { RIGS } from '../audio/guitarRig.js';
import { tuningById } from '../audio/theory.js';
import { playFloat, stopSynth } from '../audio/synth.js';
import { openMic } from '../audio/mic.js';
import { encodeWav } from '../audio/encode.js';
import { storeTake } from '../ui/takes.js';
import { newRiff } from './vault.js';
import { saveFile } from '../lib/platform.js';

const SR = 44100;
const LENGTHS = [[2, 'COURT'], [4, 'MOYEN'], [8, 'LONG']];
const TUNING_OPTS = RIFF_TUNINGS.map((id) => [id, tuningById(id).label]);
const store = { get: (k, d) => { try { return localStorage.getItem('bubu.riffs.' + k) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem('bubu.riffs.' + k, String(v)); } catch { /* stockage indisponible */ } } };
const newSeed = () => Math.floor(Math.random() * 99999) + 1;
const fileName = (t) => (t || 'riff').replace(/[^A-Za-zÀ-ÿ0-9 _-]/g, '').trim() || 'riff';

/** Bouton lecture/arrêt autonome : un seul son à la fois dans toute la page (stopSynth coupe le précédent). */
function player(label, render) {
  let playing = false, timer = 0;
  const btn = h('button', { class: 'btn btn--big', type: 'button', 'aria-pressed': 'false', onclick: () => (playing ? stop() : start()) }, label);
  const set = (v) => { playing = v; btn.textContent = v ? '■ STOP' : label; btn.setAttribute('aria-pressed', String(v)); };
  function stop() { clearTimeout(timer); if (playing) stopSynth(); set(false); }
  function start() {
    const r = render();
    if (!r) return;
    document.dispatchEvent(new CustomEvent('bubu:riffs-play', { detail: btn }));
    playFloat(r.data, r.sr); set(true);
    clearTimeout(timer); timer = setTimeout(() => set(false), (r.data.length / r.sr) * 1000 + 100);
  }
  // un autre bouton démarre : celui-ci repasse à ▶ (le son, lui, a déjà été remplacé)
  const other = (e) => { if (!btn.isConnected && !playing) return; if (e.detail !== btn && playing) { clearTimeout(timer); set(false); } };
  document.addEventListener('bubu:riffs-play', other);
  const dispose = () => document.removeEventListener('bubu:riffs-play', other);
  return { btn, stop: () => stop(), dispose: () => { stop(); dispose(); }, restart: () => { if (playing) start(); } };
}

const chips = (label, opts, get, set, { big = false } = {}) => {
  const row = h('div', { class: `chips riffgen__chips${big ? ' riffgen__chips--big' : ''}`, role: 'radiogroup', 'aria-label': label },
    opts.map(([v, l, title]) => h('button', { class: `btn ${big ? 'chip--big' : 'btn--sm'}`, type: 'button', role: 'radio', title: title || null, 'aria-checked': String(String(get()) === String(v)),
      onclick: (e) => { [...row.children].forEach((b) => b.setAttribute('aria-checked', String(b === e.currentTarget))); set(v); } }, l)));
  return h('div', { class: 'riffgen__opt' }, h('span', { class: 'label' }, label), row);
};
const tabBox = (tab, label) => h('pre', { class: 'tabbox', style: { overflowX: 'auto', whiteSpace: 'pre', margin: 0 }, 'aria-label': label }, toText(tab, { width: 72, header: false }));

// ---------------------------------------------------------------- CRÉER
function createPane() {
  const S = { style: store.get('style', 'crust'), tuning: store.get('tuning', 'dropD'), bars: Number(store.get('bars', 4)), seed: newSeed(), bpm: '', progression: null, texture: null };
  if (!RIFF_TUNINGS.includes(S.tuning)) S.tuning = 'dropD';
  if (!RIFF_STYLES.some((s) => s.id === S.style)) S.style = 'crust';
  let tab = null;
  const out = h('div', { class: 'riffgen__tab' });
  const info = h('p', { class: 'riffgen__info' });
  const chordRow = h('div', { class: 'chips riffgen__bars', role: 'group', 'aria-label': 'Accord de chaque mesure' });
  const play = player('▶ ÉCOUTER', () => {
    if (!tab) return null;
    const { events, total } = noteEvents(tab);
    return { data: renderEvents(events, SR, { instrument: 'heavy', rig: S.style, length: total, wrap: true, tail: 0.6 }), sr: SR };
  });

  function plan() { const p = planRiff({ style: S.style, bars: S.bars, seed: S.seed }); S.progression = p.progression; S.texture = p.texture; }
  function gen() {
    try { tab = generateRiff({ style: S.style, tuning: S.tuning, bars: S.bars, seed: S.seed, tempo: S.bpm ? Number(S.bpm) : null, progression: S.progression, texture: S.texture }); }
    catch (e) { out.replaceChildren(h('p', { class: 'note' }, 'Génération impossible : ' + e.message)); tab = null; return; }
    out.replaceChildren(tabBox(tab, 'Tablature du riff'));
    const st = styleById(S.style);
    info.textContent = `${st.hint} ${tab.tempo} BPM · ${tuningById(S.tuning).label} · son : ${RIGS[S.style]?.label || ''}.`;
    chordRow.replaceChildren(...S.progression.map((c, i) => h('button', { class: 'btn btn--sm riffgen__bar', type: 'button', title: 'Changer l’accord de cette mesure',
      'aria-label': `Mesure ${i + 1}, case ${c} sur la corde grave. Changer.`,
      onclick: () => { S.progression = S.progression.map((x, k) => (k === i ? chordChoices(S.style, x)[0] : x)); gen(); } },
      h('span', { class: 'riffgen__barn' }, `MESURE ${i + 1}`), ` CASE ${c}`)));
    play.restart(); // on entend tout de suite le nouveau riff
  }
  const reroll = () => { S.seed = newSeed(); seedIn.value = S.seed; plan(); gen(); };
  const keep = async () => {
    if (!tab) return;
    play.stop();
    const r = await newRiff({ title: tab.title, tuning: S.tuning, bpm: tab.tempo, tags: ['généré', styleById(S.style).label.toLowerCase()] });
    const rec = await db.save('tabs', { riffId: r.id, title: tab.title, data: tab });
    await db.patch('riffs', r.id, { tabId: rec.id });
    toast('Riff gardé dans MES RIFFS.');
    go(`/vault/riff/${r.id}`);
  };
  const midi = () => { if (tab) saveFile(new Blob([toMidi(tab).bytes], { type: 'audio/midi' }), `${fileName(tab.title)}.mid`); };

  const seedIn = h('input', { type: 'number', min: 1, max: 999999, value: S.seed, 'aria-label': 'Graine', onchange: (e) => { S.seed = Math.max(1, Number(e.target.value) || 1); plan(); gen(); } });
  const tuningSel = selectEl(TUNING_OPTS, S.tuning, { 'aria-label': 'Accordage', onchange: (e) => { S.tuning = e.target.value; store.set('tuning', S.tuning); gen(); } });
  const affiner = h('details', { class: 'drawer riffgen__more' }, h('summary', null, 'AFFINER'),
    h('div', { class: 'form-grid', style: { '--cols': 3 } },
      field('TEMPO (VIDE = DU STYLE)', h('input', { type: 'number', min: 40, max: 300, value: S.bpm, placeholder: 'auto', 'aria-label': 'Tempo', oninput: (e) => { S.bpm = e.target.value; }, onchange: gen })),
      field('GRAINE', seedIn),
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'FICHIER'), h('button', { class: 'btn btn--sm', type: 'button', onclick: midi }, 'EXPORT MIDI'))),
    h('p', { class: 'muted', style: { fontSize: '14px' } }, 'La graine est le numéro du riff : la même graine redonne le même riff.'));

  plan(); gen();
  const node = h('div', { class: 'stack', style: { gap: '22px' } },
    chips('STYLE', RIFF_STYLES.map((s) => [s.id, s.label, s.hint]), () => S.style, (v) => { S.style = v; store.set('style', v); plan(); gen(); }, { big: true }),
    h('div', { class: 'riffgen__row' },
      h('div', { class: 'riffgen__opt' }, h('span', { class: 'label' }, 'ACCORDAGE'), tuningSel),
      chips('LONGUEUR', LENGTHS, () => S.bars, (v) => { S.bars = Number(v); store.set('bars', v); plan(); gen(); })),
    h('div', { class: 'riffgen__stage' },
      h('div', { class: 'riffgen__actions' },
        h('button', { class: 'btn btn--solid btn--big', type: 'button', onclick: reroll }, 'NOUVEAU RIFF'),
        play.btn,
        h('button', { class: 'btn btn--big', type: 'button', onclick: keep }, 'GARDER CE RIFF')),
      info,
      h('div', { class: 'riffgen__opt' }, h('span', { class: 'label' }, 'ACCORDS · UN CLIC CHANGE LA MESURE'), chordRow),
      out),
    affiner);
  return { node, cleanup: () => play.stop(), dispose: () => play.dispose() };
}

// ---------------------------------------------------------------- JOUE → TAB
function playPane() {
  const S = { tuning: store.get('tuning', 'dropD'), tempo: Number(store.get('playTempo', 80)), bars: Number(store.get('playBars', 4)) };
  if (!RIFF_TUNINGS.includes(S.tuning)) S.tuning = 'dropD';
  let mic = null, recTimer = 0, takeData = null, takeSr = SR, result = null, cancelled = false;
  const status = h('p', { class: 'riffgen__status', role: 'status', 'aria-live': 'polite' }, 'Prêt.');
  const out = h('div', { class: 'riffgen__tab' });
  const after = h('div', { class: 'riffgen__actions', hidden: true });

  const playTab = player('▶ LA TAB', () => {
    if (!result) return null;
    const { events, total } = noteEvents(result.tab);
    return { data: renderEvents(events, SR, { instrument: 'heavy', rig: 'sludge', length: total, wrap: true, tail: 0.6 }), sr: SR };
  });
  const playTake = player('▶ MA PRISE', () => (takeData ? { data: takeData, sr: takeSr } : null));

  const recBtn = h('button', { class: 'btn btn--solid btn--big', type: 'button', onclick: () => (mic ? cancel() : record()) }, '● JOUER');
  const setRec = (v) => { recBtn.textContent = v ? '■ ARRÊTER' : '● JOUER'; recBtn.setAttribute('aria-pressed', String(v)); };

  function closeMic() { clearInterval(recTimer); if (mic) { try { mic.sp?.disconnect(); } catch { /* déjà */ } mic.stop(); } mic = null; setRec(false); }
  function cancel() { cancelled = true; closeMic(); status.textContent = 'Prise arrêtée. Rien n’a été écrit.'; }

  async function record() {
    playTab.stop(); playTake.stop(); stopSynth();
    cancelled = false; result = null; takeData = null; after.hidden = true; out.replaceChildren();
    try { mic = await openMic({ fftSize: 2048 }); } catch (e) { status.textContent = e.message; mic = null; return; }
    const ctx = mic.ctx, sr = ctx.sampleRate, beat = 60 / S.tempo, bars = S.bars;
    const outLat = (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
    const t0 = ctx.currentTime + 0.5;                    // premier clic du décompte
    const grid = t0 + 4 * beat;                          // début de la mesure 1
    const end = grid + bars * 4 * beat + Math.min(2, 2 * beat); // on laisse sonner la dernière note
    // métronome : décompte d'une mesure puis clic sur chaque temps, premier temps accentué
    for (let i = 0; i < 4 + bars * 4; i++) {
      const t = t0 + i * beat, o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = i % 4 === 0 ? 2200 : 1500;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(i < 4 ? 0.6 : 0.35, t + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
      o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.06);
    }
    // capture brute dans le même contexte que le métronome : chaque bloc arrive avec sa date, la grille est connue à l'échantillon près
    const size = 2048, chunks = [];
    let first = null;
    const sp = ctx.createScriptProcessor(size, 1, 1);
    sp.onaudioprocess = (e) => { if (first === null) first = e.playbackTime - size / sr; chunks.push(new Float32Array(e.inputBuffer.getChannelData(0))); };
    mic.source.connect(sp); sp.connect(ctx.destination); // sortie muette (tampon vide) : seulement pour que le bloc tourne
    mic.sp = sp;
    setRec(true);
    recTimer = setInterval(() => {
      const now = ctx.currentTime;
      if (now < grid) status.textContent = `DÉCOMPTE… ${Math.min(4, Math.max(1, Math.floor((now - t0) / beat) + 1))}`;
      else if (now < grid + bars * 4 * beat) status.textContent = `JOUE · MESURE ${Math.floor((now - grid) / (4 * beat)) + 1} / ${bars}`;
      else status.textContent = 'ÇA SONNE ENCORE…';
      if (now >= end) finish(chunks, first, grid + outLat, sr);
    }, 60);
  }

  async function finish(chunks, first, gridAt, sr) {
    closeMic();
    if (cancelled) return;
    const len = chunks.reduce((s, c) => s + c.length, 0), data = new Float32Array(len);
    let k = 0; for (const c of chunks) { data.set(c, k); k += c.length; }
    takeData = data; takeSr = sr;
    status.textContent = 'BUBU écoute la prise et écrit la TAB…';
    await new Promise((r) => setTimeout(r, 30));
    try {
      result = transcribe(data, sr, { tuning: S.tuning, tempo: S.tempo, bars: S.bars, gridStart: Math.max(0, gridAt - (first ?? 0)), title: 'PRISE ' + new Date().toLocaleDateString('fr-FR') });
    } catch (e) { status.textContent = 'Lecture impossible : ' + e.message; return; }
    if (!result.notes.length) { status.textContent = 'Aucune note entendue. Vérifie l’entrée audio et le volume, puis rejoue.'; result = null; return; }
    const doubt = result.notes.filter((n) => n.unsure).map((n) => `mesure ${Math.floor(n.tick / 192) + 1}, temps ${Math.floor((n.tick % 192) / 48) + 1}`);
    out.replaceChildren(tabBox(result.tab, 'Tablature de la prise'),
      doubt.length ? h('p', { class: 'riffgen__info' }, `À VÉRIFIER (${doubt.length}) : ${doubt.join(' · ')}.`) : '');
    status.textContent = `${result.notes.length} attaques écrites${doubt.length ? `, ${doubt.length} à vérifier à l’oreille` : ''}. Écoute LA TAB et compare avec TA PRISE.`;
    after.hidden = false;
  }

  const keep = async () => {
    if (!result) return;
    playTab.stop(); playTake.stop();
    const blob = new Blob([encodeWav([takeData], takeSr)], { type: 'audio/wav' });
    const take = await storeTake(blob, { name: result.tab.title, meta: { source: 'joue-tab' } });
    const r = await newRiff({ title: result.tab.title, tuning: S.tuning, bpm: S.tempo, tags: ['joué'], takes: [take.id] });
    const rec = await db.save('tabs', { riffId: r.id, title: result.tab.title, data: result.tab });
    await db.patch('riffs', r.id, { tabId: rec.id });
    toast('TAB et prise gardées dans MES RIFFS.');
    go(`/vault/riff/${r.id}`);
  };
  after.append(playTab.btn, playTake.btn, h('button', { class: 'btn btn--big', type: 'button', onclick: keep }, 'GARDER'), h('button', { class: 'btn btn--big', type: 'button', onclick: record }, 'RECOMMENCER'));

  const tuningSel = selectEl(TUNING_OPTS, S.tuning, { 'aria-label': 'Accordage de la guitare', onchange: (e) => { S.tuning = e.target.value; store.set('tuning', S.tuning); } });
  const tempoIn = h('input', { type: 'number', min: 40, max: 240, value: S.tempo, 'aria-label': 'Tempo du métronome', onchange: (e) => { S.tempo = Math.min(240, Math.max(40, Number(e.target.value) || 80)); e.target.value = S.tempo; store.set('playTempo', S.tempo); } });
  const node = h('div', { class: 'stack', style: { gap: '22px' } },
    h('div', { class: 'riffgen__row' },
      h('div', { class: 'riffgen__opt' }, h('span', { class: 'label' }, 'ACCORDAGE'), tuningSel),
      h('div', { class: 'riffgen__opt' }, h('span', { class: 'label' }, 'TEMPO'), tempoIn),
      chips('MESURES', [[2, '2'], [4, '4'], [8, '8']], () => S.bars, (v) => { S.bars = Number(v); store.set('playBars', v); })),
    h('p', { class: 'riffgen__info' }, 'Un décompte de 4 clics, puis joue ton riff au clic. Pour une TAB juste : saturation oui, délai et réverbe coupés, notes seules ou accords de puissance. Les arpèges qui laissent sonner les cordes sont écrits comme l’accord, à vérifier.'),
    h('div', { class: 'riffgen__stage' }, h('div', { class: 'riffgen__actions' }, recBtn), status, out, after));
  return { node, cleanup: () => { cancelled = true; closeMic(); playTab.stop(); playTake.stop(); }, dispose: () => { playTab.dispose(); playTake.dispose(); } };
}

// ---------------------------------------------------------------- page
export async function riffGenTool() {
  const panes = { creer: null, jouer: null };
  let mode = store.get('mode', 'creer') === 'jouer' ? 'jouer' : 'creer';
  const host = h('div');
  const tabs = h('div', { class: 'tabs riffgen__modes', role: 'tablist', 'aria-label': 'Mode' });
  const show = () => {
    for (const [k, p] of Object.entries(panes)) if (p && k !== mode) p.cleanup();
    panes[mode] ||= mode === 'creer' ? createPane() : playPane();
    host.replaceChildren(panes[mode].node);
    [...tabs.children].forEach((b) => b.setAttribute('aria-selected', String(b.dataset.mode === mode)));
  };
  tabs.append(...[['creer', 'CRÉER'], ['jouer', 'JOUE → TAB']].map(([k, label]) => h('button', { class: 'tab', type: 'button', role: 'tab', 'data-mode': k, 'aria-selected': String(k === mode),
    onclick: () => { if (mode === k) return; mode = k; store.set('mode', k); show(); } }, label)));
  show();
  const node = h('div', { class: 'riffgen stack', style: { gap: '18px' } }, tabs, host);
  return { node, cleanup: () => Object.values(panes).forEach((p) => { p?.cleanup(); p?.dispose(); }) };
}
