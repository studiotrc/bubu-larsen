// Éditeur de tablatures complet : saisie au clavier / au manche / au pavé de cases, accords, durées, mesures, reprises, sections,
// techniques, accordage libre (4 à 8 cordes), lecteur synchronisé, exports. Toute la logique de données vit dans tab/model.js (pur).
import { h, slug } from '../lib/dom.js';
import { saveFile } from '../lib/platform.js';
import * as T from '../tab/model.js';
import { renderMeasure, hitTest, measureLayout, LH, TOP } from './tabRender.js';
import { neck } from './neck.js';
import { icon } from './icons.js';
import { toast, promptBox, confirmBox } from './common.js';
import { createPlayer, audition } from '../tab/player.js';
import { INSTRUMENTS, noteEvents, renderEvents } from '../tab/events.js';
import { toText, toMidi } from '../tab/export.js';
import { toMusicXML, fromMusicXML, xmlFromFile } from '../tab/musicxml.js';
import { toPDF } from '../tab/pdf.js';
import { fromAscii } from '../tab/ascii.js';
import { encodeWav, encodeAiff } from '../audio/encode.js';
import { unzip } from '../lib/zip.js';
import { TUNINGS, noteToMidi, SCALES, NOTE_SHARP, mod12 } from '../audio/theory.js';

const DUR_BASES = [['w', 192, 'RONDE'], ['h', 96, 'BLANCHE'], ['q', 48, 'NOIRE'], ['e', 24, 'CROCHE'], ['s', 12, 'DOUBLE'], ['t', 6, 'TRIPLE']];
const SPEEDS = [25, 35, 50, 60, 70, 80, 90, 100, 110, 125];
const NOTE_PC = NOTE_SHARP;

/** Accordages proposés pour n cordes. */
export function tuningPresets(n) {
  const std = T.STANDARD[n];
  const out = [];
  if (n === 6) for (const t of TUNINGS) out.push({ id: t.id, label: t.label, midis: t.strings.map(noteToMidi) });
  else {
    out.push({ id: 'std', label: 'Standard', midis: [...std] });
    out.push({ id: 'std-1', label: 'Standard −1 (ré♯)', midis: std.map((m) => m - 1) });
    out.push({ id: 'std-2', label: 'Standard −2 (ré)', midis: std.map((m) => m - 2) });
    out.push({ id: 'std-4', label: 'Standard −4 (si♭ grave)', midis: std.map((m) => m - 4) });
    out.push({ id: 'drop', label: 'Drop (corde grave −2)', midis: std.map((m, i) => (i === 0 ? m - 2 : m)) });
  }
  return out;
}

const btn = (label, title, onclick, { ic = null, pressed, cls = '' } = {}) => h('button', { class: `btn btn--sm ${cls}`, type: 'button', title, 'aria-pressed': pressed == null ? null : String(pressed), onclick }, ic ? icon(ic, { size: 16 }) : null, label ? h('span', null, label) : null);

function download(name, data, mime) {
  // un seul système d'export : saveFile (Tauri, sélecteur de fichier, ou téléchargement)
  return saveFile(data instanceof Blob ? data : new Blob([data], { type: mime }), name);
}
const fmtClock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/**
 * opts : { tab, onChange(tab), fileBase }
 * Renvoie { node, getTab(), setTab(tab), destroy(), player }.
 */
export function tabEditor({ tab: initial, onChange = () => {}, fileBase = 'tablature' }) {
  let tab = JSON.parse(JSON.stringify(initial));
  T.normalizeTab(tab);
  const S = { cur: { mi: 0, bi: 0, s: Math.min(tab.tuning.length - 1, 2) }, sel: { a: 0, b: 0 }, hist: [], fut: [], clip: null, dur: 24, dotted: false, tuplet: false, auto: true, listen: true, follow: true, instrument: 'clean', lastKey: null, lastAt: 0, digit: '', digitAt: 0, advance: null, ramp: { on: false, from: 50, step: 5, every: 2 }, view: window.innerWidth < 700 ? 'line' : 'page', scale: { root: '', key: 'minor', labels: 'note' } };
  const root = h('div', { class: 'tabed', tabindex: 0, role: 'application', 'aria-label': 'Éditeur de tablature' });
  const status = h('div', { class: 'tabed__status', role: 'status', 'aria-live': 'polite' });
  const flow = h('div', { class: 'tabflow' });
  const scroller = h('div', { class: 'tabscroll' }, flow);
  const playhead = h('div', { class: 'tabplay', hidden: true });
  flow.append(playhead);
  let els = [];
  let playing = null; // { mi, bi } temps en surbrillance
  let nk = null;

  // ---------- lecteur ----------
  const player = createPlayer({
    getTab: () => tab,
    onState: () => syncRack(),
    onEnd: () => { clearPlayMarks(); syncRack(); },
    onLoop: (n) => {
      if (!S.ramp.on) return;
      const next = Math.min(100, S.ramp.from + S.ramp.step * Math.floor(n / S.ramp.every));
      if (next !== Math.round(player.state().speed * 100)) { player.set({ speed: next / 100 }); speedSel.value = String(nearestSpeed(next)); toast(`Vitesse ${next} %`, { ms: 1400 }); }
    },
  });
  const nearestSpeed = (p) => SPEEDS.reduce((b, v) => (Math.abs(v - p) < Math.abs(b - p) ? v : b), SPEEDS[0]);

  // ---------- état / rendu ----------
  const curBeat = () => tab.measures[S.cur.mi]?.beats[S.cur.bi];
  const curNote = () => curBeat()?.notes.find((n) => n.s === S.cur.s);
  const view = (mi) => ({ cur: S.cur, selected: mi >= Math.min(S.sel.a, S.sel.b) && mi <= Math.max(S.sel.a, S.sel.b) });

  function drawAll() {
    els = [];
    flow.replaceChildren(playhead);
    tab.measures.forEach((_, mi) => { const el = renderMeasure(tab, mi, view(mi)); els.push(el); flow.append(el); });
    flow.classList.toggle('tabflow--line', S.view === 'line');
  }
  function drawMeasure(mi) {
    if (mi < 0 || mi >= tab.measures.length) return;
    const el = renderMeasure(tab, mi, view(mi));
    if (els[mi]) els[mi].replaceWith(el); else flow.append(el);
    els[mi] = el;
  }
  function redrawSel(prevSel) { // sélection ou curseur modifiés : redessine ce qui change
    const all = new Set([...(prevSel || []), S.cur.mi]);
    for (let i = Math.min(S.sel.a, S.sel.b); i <= Math.max(S.sel.a, S.sel.b); i++) all.add(i);
    for (const i of all) drawMeasure(i);
  }
  const selRange = () => [Math.min(S.sel.a, S.sel.b), Math.max(S.sel.a, S.sel.b)];

  function describeCursor() {
    const b = curBeat(), n = curNote();
    const sName = T.noteNameOf(tab.tuning[S.cur.s]);
    status.textContent = `MESURE ${S.cur.mi + 1}/${tab.measures.length} · TEMPS ${S.cur.bi + 1} · CORDE ${S.cur.s + 1} (${sName}) · ${n ? `CASE ${n.f} = ${T.midiNote(T.notePitch(tab, n))}` : b?.rest ? 'SILENCE' : 'VIDE'} · ${T.durLabel(b?.dur ?? S.dur).toUpperCase()}`;
  }
  function updateNeck() {
    if (!nk) return;
    const marks = [];
    const m = tab.measures[S.cur.mi];
    m?.beats.forEach((b, bi) => b.notes.forEach((n) => { if (bi !== S.cur.bi) marks.push({ s: n.s, f: n.f, kind: 'ghost' }); }));
    curBeat()?.notes.forEach((n) => marks.push({ s: n.s, f: n.f, kind: n.s === S.cur.s ? 'sel' : 'note', label: noteLabelShort(n) }));
    nk.setMarks(marks);
  }
  const noteLabelShort = (n) => (n.mute ? 'x' : String(n.f));

  function syncTools() {
    describeCursor();
    const n = curNote();
    for (const [id, el] of Object.entries(techBtns)) el.setAttribute('aria-pressed', String(!!n && TECH[id].get(n)));
    for (const [v, el] of durBtns) el.setAttribute('aria-pressed', String(S.base === v));
    dotBtn.setAttribute('aria-pressed', String(S.dotted)); tripBtn.setAttribute('aria-pressed', String(S.tuplet));
    autoBtn.setAttribute('aria-pressed', String(S.auto));
    undoBtn.disabled = !S.hist.length; redoBtn.disabled = !S.fut.length;
    const [a, b] = selRange();
    selInfo.textContent = a === b ? `MESURE ${a + 1}` : `MESURES ${a + 1}–${b + 1}`;
    pasteBtn.disabled = !S.clip;
    updateNeck();
  }

  // ---------- édition ----------
  function pushHistory(coalesceKey) {
    const now = performance.now();
    const co = coalesceKey && S.lastKey === coalesceKey && now - S.lastAt < 900;
    if (!co) { S.hist.push(JSON.stringify(tab)); if (S.hist.length > 150) S.hist.shift(); }
    S.fut.length = 0; S.lastKey = coalesceKey || null; S.lastAt = now;
  }
  let invTimer = null;
  function changed(redraw = [S.cur.mi]) {
    clampCursor();
    if (redraw === 'all') drawAll(); else for (const i of new Set(redraw)) drawMeasure(i);
    syncTools();
    onChange(tab);
    clearTimeout(invTimer); invTimer = setTimeout(() => player.invalidate(), 220);
    if (!nameInput.matches(':focus')) nameInput.value = tab.title;
    stats();
  }
  /** Applique une modification avec historique. fn(tab) peut renvoyer 'all' ou un tableau de mesures à redessiner. */
  function edit(fn, { key = null, redraw = null } = {}) {
    pushHistory(key);
    const r = fn(tab);
    changed(redraw || (r === 'all' || Array.isArray(r) ? r : [S.cur.mi]));
  }
  function clampCursor() {
    S.cur.mi = Math.max(0, Math.min(tab.measures.length - 1, S.cur.mi));
    const m = tab.measures[S.cur.mi];
    S.cur.bi = Math.max(0, Math.min(m.beats.length - 1, S.cur.bi));
    S.cur.s = Math.max(0, Math.min(tab.tuning.length - 1, S.cur.s));
    S.sel.a = Math.max(0, Math.min(tab.measures.length - 1, S.sel.a)); S.sel.b = Math.max(0, Math.min(tab.measures.length - 1, S.sel.b));
  }
  function undo() {
    if (!S.hist.length) return;
    S.fut.push(JSON.stringify(tab)); tab = JSON.parse(S.hist.pop()); S.lastKey = null;
    rebuildNeck(); changed('all');
  }
  function redo() {
    if (!S.fut.length) return;
    S.hist.push(JSON.stringify(tab)); tab = JSON.parse(S.fut.pop()); S.lastKey = null;
    rebuildNeck(); changed('all');
  }

  function moveCursor(mi, bi, s, { extend = false, hear = true } = {}) {
    cancelAdvance();
    if (!player.state().playing) player.stop();
    const prev = new Set([S.cur.mi, ...rangeList(selRange())]);
    S.cur = { mi, bi, s: s ?? S.cur.s }; clampCursor();
    if (!extend) { S.sel.a = S.sel.b = S.cur.mi; } else S.sel.b = S.cur.mi;
    S.digit = '';
    redrawSel(prev); syncTools(); ensureVisible(els[S.cur.mi]);
    if (hear && S.listen && !player.state().playing) { const b = curBeat(); if (b?.notes.length) audition(tab, b.notes, { instrument: S.instrument }); }
  }
  const rangeList = ([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  function step(dBeat) {
    let { mi, bi } = S.cur;
    bi += dBeat;
    while (bi >= tab.measures[mi].beats.length) { bi -= tab.measures[mi].beats.length; mi++; if (mi >= tab.measures.length) { if (dBeat > 0) { appendMeasure(); } else mi = tab.measures.length - 1; } }
    while (bi < 0) { mi--; if (mi < 0) { mi = 0; bi = 0; break; } bi += tab.measures[mi].beats.length; }
    moveCursor(mi, bi, undefined, { hear: true });
  }
  function appendMeasure() { pushHistory(); T.insertMeasure(tab, tab.measures.length); drawAll(); onChange(tab); clearTimeout(invTimer); invTimer = setTimeout(() => player.invalidate(), 220); stats(); }

  function applyDurationToCursor() {
    const b = curBeat();
    if (!b || b.dur === S.dur) return;
    edit((t) => { T.setBeatDur(t, S.cur.mi, S.cur.bi, S.dur); const i = t.measures[S.cur.mi].beats.indexOf(b); if (i >= 0) S.cur.bi = i; });
  }
  function setBaseDur(base) { S.base = base; S.dur = base; if (S.dotted) S.dur = T.VALID_DURS.includes(base * 1.5) ? base * 1.5 : base; else if (S.tuplet) S.dur = T.VALID_DURS.includes((base * 2) / 3) ? (base * 2) / 3 : base; applyDurationToCursor(); syncTools(); }

  /** Pose une case sur la corde du curseur. coalesce = second chiffre d'un nombre à deux chiffres. */
  function setFret(f, { coalesce = false, advance = false } = {}) {
    if (f < 0 || f > tab.frets) return;
    const b = curBeat();
    const prev = curNote();
    const wasRest = !b.notes.length;
    edit((t) => {
      if (wasRest && b.dur !== S.dur) { T.setBeatDur(t, S.cur.mi, S.cur.bi, S.dur); const i = t.measures[S.cur.mi].beats.indexOf(b); if (i >= 0) S.cur.bi = i; }
      const keep = prev ? Object.fromEntries(Object.entries(prev).filter(([k]) => k !== 's' && k !== 'f')) : {};
      T.setNote(t, S.cur.mi, S.cur.bi, S.cur.s, f, keep);
    }, { key: coalesce ? 'fret' : null });
    if (S.listen) audition(tab, [{ s: S.cur.s, f, ...(prev ? {} : {}) }], { instrument: S.instrument });
    if (advance) step(1);
  }
  function enterDigit(d) {
    const now = performance.now();
    let f = d, co = false;
    if (S.digit && now - S.digitAt < 850 && Number(S.digit + d) <= tab.frets) { f = Number(S.digit + d); co = true; }
    S.digit = String(f); S.digitAt = now;
    setFret(f, { coalesce: co });
    cancelAdvance();
    if (S.auto) S.advance = setTimeout(() => { S.advance = null; S.digit = ''; step(1); }, 700);
  }
  function cancelAdvance() { if (S.advance) { clearTimeout(S.advance); S.advance = null; } }

  function removeAtCursor() {
    cancelAdvance();
    const b = curBeat();
    if (!b) return;
    edit((t) => { if (curNote()) T.removeNote(t, S.cur.mi, S.cur.bi, S.cur.s); else T.clearBeat(t, S.cur.mi, S.cur.bi); });
  }
  function toggleRest() { cancelAdvance(); edit((t) => { T.clearBeat(t, S.cur.mi, S.cur.bi); }); }

  // techniques
  const tg = (key, val) => ({ get: (n) => n[key] === val, set: (n, on) => { if (on) delete n[key]; else n[key] = val; } });
  const flag = (key) => ({ get: (n) => !!n[key], set: (n, on) => { if (on) delete n[key]; else n[key] = true; } });
  const TECH = {
    hammer: { ...tg('link', 'h'), label: 'H', title: 'Hammer-on vers la note suivante (H)', ic: 'hammer', key: 'h' },
    pull: { ...tg('link', 'p'), label: 'P', title: 'Pull-off vers la note suivante (P)', key: 'p' },
    slide: { ...tg('slide', 'to'), label: '/', title: 'Glissé vers la note suivante (/)', ic: 'slide', key: '/' },
    bend: { get: (n) => !!n.bend, set: (n, on) => { const cycle = [undefined, 1, 2, 3, 4]; const i = cycle.indexOf(n.bend?.to); const nx = cycle[(i + 1) % cycle.length]; if (nx === undefined) delete n.bend; else n.bend = { ...(n.bend || {}), to: nx }; void on; }, label: 'BEND', title: 'Bend : ½ → 1 → 1½ → 2 tons → aucun (B)', ic: 'bend', key: 'b' },
    release: { get: (n) => n.bend?.release != null, set: (n, on) => { if (!n.bend) return; if (on) delete n.bend.release; else n.bend.release = 0; }, label: 'RELÂCHER', title: 'Relâcher le bend (R)', key: 'r' },
    vib: { ...flag('vib'), label: '~', title: 'Vibrato (V)', ic: 'vib', key: 'v' },
    trem: { ...flag('trem'), label: 'TREM', title: 'Trémolo picking (E)', key: 'e' },
    pm: { ...flag('pm'), label: 'P.M.', title: 'Palm mute (M)', ic: 'pm', key: 'm' },
    mute: { ...flag('mute'), label: 'X', title: 'Note étouffée (X)', ic: 'mute', key: 'x' },
    ghost: { ...flag('ghost'), label: '( )', title: 'Note fantôme (G)', ic: 'ghost', key: 'g' },
    tap: { ...flag('tap'), label: 'TAP', title: 'Tapping (T)', ic: 'tap', key: 't' },
    tie: { ...flag('tie'), label: 'LIÉE', title: 'Liaison : prolonge la note précédente de la même corde (L)', key: 'l' },
    harm: { get: (n) => !!n.harm, set: (n) => { if (!n.harm) n.harm = 'nat'; else if (n.harm === 'nat') n.harm = 'art'; else delete n.harm; }, label: 'HARM', title: 'Harmonique naturelle → artificielle → aucune (O)', ic: 'harm', key: 'o' },
  };
  const TECH_KEYS = Object.fromEntries(Object.entries(TECH).map(([id, t]) => [t.key, id]));
  function toggleTech(id) {
    const b = curBeat();
    if (!b || !b.notes.length) { toast('Pose d’abord une note pour lui appliquer une technique.', { ms: 2200 }); return; }
    const target = curNote() ? [curNote()] : b.notes;
    const on = target.every((n) => TECH[id].get(n));
    edit((t) => {
      const beat = t.measures[S.cur.mi].beats[S.cur.bi];
      const list = beat.notes.filter((n) => target.some((x) => x.s === n.s));
      for (const n of list) TECH[id].set(n, on);
    });
    if (S.listen) audition(tab, curBeat().notes, { instrument: S.instrument });
  }
  function toggleBarre() {
    const b = curBeat();
    if (!b || b.notes.length < 2) { toast('Un barré demande au moins deux notes sur le temps.', { ms: 2200 }); return; }
    edit((t) => {
      const beat = t.measures[S.cur.mi].beats[S.cur.bi];
      if (beat.barre) delete beat.barre;
      else { const fr = Math.min(...beat.notes.map((n) => n.f).filter((f) => f > 0), 99); beat.barre = { fret: fr === 99 ? 0 : fr, from: Math.min(...beat.notes.map((n) => n.s)), to: Math.max(...beat.notes.map((n) => n.s)) }; }
    });
  }

  // mesures
  const measureOp = (fn, redraw = 'all') => edit((t) => { const [a, b] = selRange(); fn(t, a, b); return redraw; });
  function copySel() { const [a, b] = selRange(); S.clip = tab.measures.slice(a, b + 1).map((m) => JSON.parse(JSON.stringify(m))); toast(`${S.clip.length} mesure(s) copiée(s)`, { ms: 1400 }); syncTools(); }
  function pasteAtCursor() {
    if (!S.clip) return;
    edit((t) => { S.clip.forEach((m, k) => { const at = S.cur.mi + k; if (at >= t.measures.length) T.insertMeasure(t, t.measures.length); T.pasteMeasure(t, at, m); }); S.sel.a = S.cur.mi; S.sel.b = S.cur.mi + S.clip.length - 1; return 'all'; });
  }
  function clearSel() { measureOp((t, a, b) => { for (let i = a; i <= b; i++) t.measures[i] = { ...T.emptyMeasure(t, i), id: t.measures[i].id, repeatStart: t.measures[i].repeatStart, repeatEnd: t.measures[i].repeatEnd }; }); }
  function deleteSel() { measureOp((t, a, b) => { for (let i = b; i >= a; i--) T.deleteMeasure(t, i); S.sel.a = S.sel.b = Math.min(a, t.measures.length - 1); S.cur.mi = S.sel.a; S.cur.bi = 0; }); }
  function insertBefore() { measureOp((t, a) => { T.insertMeasure(t, a); S.cur = { mi: a, bi: 0, s: S.cur.s }; S.sel.a = S.sel.b = a; }); }
  function insertAfter() { measureOp((t, a, b) => { T.insertMeasure(t, b + 1); S.cur = { mi: b + 1, bi: 0, s: S.cur.s }; S.sel.a = S.sel.b = b + 1; }); }
  function duplicateSel() { measureOp((t, a, b) => { const copies = t.measures.slice(a, b + 1).map((m) => { const c = T.cloneMeasure(m); delete c.marker; delete c.repeatStart; delete c.repeatEnd; delete c.ending; return c; }); t.measures.splice(b + 1, 0, ...copies); S.sel.a = b + 1; S.sel.b = b + copies.length; S.cur = { mi: b + 1, bi: 0, s: S.cur.s }; t.sections = (t.sections || []).map((s) => (s.from > b ? { ...s, from: s.from + copies.length, to: s.to + copies.length } : s.to > b ? { ...s, to: s.to + copies.length } : s)); }); }
  function moveSel(d) { const [a, b] = selRange(); const to = d < 0 ? a - 1 : b + 1; if (to < 0 || to >= tab.measures.length) return; measureOp((t) => { if (d < 0) { const [m] = t.measures.splice(to, 1); t.measures.splice(b, 0, m); } else { const [m] = t.measures.splice(to, 1); t.measures.splice(a, 0, m); } S.sel.a += d; S.sel.b += d; S.cur.mi += d; }); }
  function toggleRepeat() {
    measureOp((t, a, b) => {
      const first = t.measures[a], last = t.measures[b];
      if (first.repeatStart || last.repeatEnd) { delete first.repeatStart; delete last.repeatEnd; return; }
      first.repeatStart = true; last.repeatEnd = 2;
    });
  }
  function cycleRepeatCount() { const [, b] = selRange(); const m = tab.measures[b]; if (!m.repeatEnd) { toast('Pose d’abord une reprise (REPRISE).', { ms: 2000 }); return; } edit((t) => { const mm = t.measures[b]; mm.repeatEnd = mm.repeatEnd >= 8 ? 2 : mm.repeatEnd + 1; return [b]; }); toast(`Joué ${tab.measures[b].repeatEnd} fois`, { ms: 1400 }); }
  function toggleEnding(n) { measureOp((t, a, b) => { for (let i = a; i <= b; i++) { if (t.measures[i].ending === n) delete t.measures[i].ending; else t.measures[i].ending = n; } }); }
  async function sectionPrompt() {
    const [a, b] = selRange();
    const cur = (tab.sections || []).find((s) => s.from === a)?.name || tab.measures[a].marker || '';
    const name = await promptBox({ title: 'SECTION', label: `Nom de la section (mesures ${a + 1}–${b + 1}) — vide pour la retirer`, value: cur, allowEmpty: true });
    if (name == null) return;
    edit((t) => { t.sections = (t.sections || []).filter((s) => s.to < a || s.from > b); delete t.measures[a].marker; if (name.trim()) T.setSection(t, name.trim(), a, b); return 'all'; });
  }
  async function tempoPrompt() {
    const mi = S.cur.mi;
    const v = await promptBox({ title: 'CHANGEMENT DE TEMPO', label: `Tempo (BPM) à partir de la mesure ${mi + 1} — vide pour retirer`, value: String(tab.measures[mi].tempo || ''), allowEmpty: true });
    if (v == null) return;
    const n = Number(v);
    if (v.trim() && !(n >= 30 && n <= 300)) { toast('Tempo entre 30 et 300 BPM.', { error: true }); return; }
    edit((t) => { if (v.trim()) t.measures[mi].tempo = Math.round(n); else delete t.measures[mi].tempo; return 'all'; });
  }
  async function sigPrompt() {
    const mi = S.cur.mi;
    const cur = T.effectiveTimeSig(tab, mi);
    const v = await promptBox({ title: 'SIGNATURE DE LA MESURE', label: 'Chiffrage à partir de cette mesure (ex. 7/8, 5/4, 3/4) — vide pour reprendre celui du morceau', value: tab.measures[mi].timeSig ? tab.measures[mi].timeSig.join('/') : cur.join('/'), allowEmpty: true });
    if (v == null) return;
    const m = /^\s*(\d{1,2})\s*\/\s*(2|4|8|16)\s*$/.exec(v);
    if (v.trim() && !m) { toast('Format attendu : 7/8, 4/4, 5/4… (dénominateur 2, 4, 8 ou 16).', { error: true }); return; }
    edit((t) => { if (v.trim()) t.measures[mi].timeSig = [Number(m[1]), Number(m[2])]; else delete t.measures[mi].timeSig; T.normalizeTab(t); return 'all'; });
  }
  function insertBeatAt() { edit((t) => { T.insertBeat(t, S.cur.mi, S.cur.bi, S.dur); }); }
  function splitBeatAt() { const ok = T.VALID_DURS.includes(curBeat().dur / 2); if (!ok) { toast('Ce temps est trop court pour être coupé.', { ms: 2000 }); return; } edit((t) => { T.splitBeat(t, S.cur.mi, S.cur.bi); }); }
  function chordLabel() { promptBox({ title: 'NOM D’ACCORD', label: 'Texte affiché au-dessus du temps (ex. E5, Dm, break)', value: curBeat().chord || '' }).then((v) => { if (v == null) return; edit((t) => { const b = t.measures[S.cur.mi].beats[S.cur.bi]; if (v.trim()) b.chord = v.trim(); else delete b.chord; }); }); }

  // ---------- accordage / structure ----------
  function rebuildNeck() {
    const fresh = neck({ midis: tab.tuning, capo: tab.capo, frets: 22, labels: S.scale.labels, pcs: scalePcs(), rootPc: S.scale.root === '' ? null : Number(S.scale.root), onCell: onNeckCell });
    if (nk) nk.replaceWith(fresh); else neckWrap.append(fresh);
    nk = fresh; updateNeck();
  }
  const scalePcs = () => (S.scale.root === '' ? new Set() : new Set(SCALES[S.scale.key].ints.map((i) => mod12(Number(S.scale.root) + i))));
  function onNeckCell(s, f) {
    S.cur.s = s;
    const ex = curBeat().notes.find((n) => n.s === s);
    cancelAdvance();
    if (ex && ex.f === f) { removeAtCursor(); return; }
    setFret(f);
    if (S.auto) S.advance = setTimeout(() => { S.advance = null; step(1); }, 1200);
  }
  function applyTuning(midis, name) {
    const mode = tuneMode.value;
    let dropped = 0;
    edit((t) => { dropped = T.setTuning(t, midis, { mode, name }); S.cur.s = Math.min(S.cur.s, midis.length - 1); return 'all'; });
    rebuildNeck(); buildSetup();
    if (dropped) toast(`${dropped} note(s) hors des cordes ou du manche ont été retirées (Annuler pour revenir).`, { ms: 6000, action: { label: 'ANNULER', run: undo } });
  }
  function transposeBy(n) {
    const r = T.transpose(JSON.parse(JSON.stringify(tab)), n);
    if (!r.ok) { toast(`Transposition impossible : ${r.bad} note(s) sortiraient du manche.`, { error: true }); return; }
    edit((t) => { T.transpose(t, n); return 'all'; });
  }

  // ---------- panneaux ----------
  const nameInput = h('input', { type: 'text', 'aria-label': 'Titre de la tablature', value: tab.title, placeholder: 'TITRE', onchange: (e) => edit((t) => { t.title = e.target.value.trim(); return []; }) });
  const bpmInput = h('input', { type: 'number', min: 30, max: 300, value: tab.tempo, 'aria-label': 'Tempo en BPM', onchange: (e) => { const v = Math.max(30, Math.min(300, Math.round(Number(e.target.value) || 120))); e.target.value = v; edit((t) => { t.tempo = v; return []; }); } });
  const sigN = h('input', { type: 'number', min: 1, max: 16, value: tab.timeSig[0], 'aria-label': 'Temps par mesure' });
  const sigD = h('select', { 'aria-label': 'Valeur du temps' }, [2, 4, 8, 16].map((d) => h('option', { value: d, selected: d === tab.timeSig[1] }, String(d))));
  const applySig = () => edit((t) => { t.timeSig = [Math.max(1, Math.min(16, Number(sigN.value) || 4)), Number(sigD.value)]; T.normalizeTab(t); return 'all'; });
  sigN.addEventListener('change', applySig); sigD.addEventListener('change', applySig);
  const capoInput = h('input', { type: 'number', min: 0, max: 12, value: tab.capo || 0, 'aria-label': 'Capo', onchange: (e) => { const v = Math.max(0, Math.min(12, Math.round(Number(e.target.value) || 0))); edit((t) => { t.capo = v; return []; }); rebuildNeck(); } });
  const tuneMode = h('select', { 'aria-label': 'Quand l’accordage change' }, h('option', { value: 'frets' }, 'GARDER LES NUMÉROS DE CASES'), h('option', { value: 'pitches' }, 'GARDER LES HAUTEURS'));
  const stringsSel = h('select', { 'aria-label': 'Nombre de cordes', onchange: (e) => { const n = Number(e.target.value); applyTuning([...T.STANDARD[n]], T.tuningLabel(T.STANDARD[n])); } }, [4, 5, 6, 7, 8].map((n) => h('option', { value: n, selected: n === tab.tuning.length }, `${n} CORDES`)));
  const presetSel = h('select', { 'aria-label': 'Accordage prédéfini', onchange: (e) => { const p = tuningPresets(tab.tuning.length).find((x) => x.id === e.target.value); if (p) applyTuning(p.midis, p.label); } });
  const stringRow = h('div', { class: 'tabed__strings' });
  function buildSetup() {
    stringsSel.value = String(tab.tuning.length);
    const presets = tuningPresets(tab.tuning.length);
    const match = presets.find((p) => p.midis.every((m, i) => m === tab.tuning[i]));
    presetSel.replaceChildren(h('option', { value: '', selected: !match }, match ? '— personnalisé —' : tab.tuningName || 'PERSONNALISÉ'), ...presets.map((p) => h('option', { value: p.id, selected: match?.id === p.id }, p.label)));
    stringRow.replaceChildren(...[...tab.tuning.keys()].reverse().map((s) => {
      const m = tab.tuning[s];
      const pc = h('select', { 'aria-label': `Note de la corde ${s + 1}` }, NOTE_PC.map((n, i) => h('option', { value: i, selected: i === mod12(m) }, n)));
      const oct = h('input', { type: 'number', min: 0, max: 6, value: Math.floor(m / 12) - 1, 'aria-label': `Octave de la corde ${s + 1}` });
      const apply = () => { const next = [...tab.tuning]; next[s] = 12 * (Number(oct.value) + 1) + Number(pc.value); if (next.some((v, i) => i > 0 && v < next[i - 1] - 24)) { /* accordages libres : aucune contrainte d'ordre */ } applyTuning(next, T.tuningLabel(next, TUNINGS.map((t) => ({ label: t.label, strings: t.strings.map(noteToMidi) })))); };
      pc.addEventListener('change', apply); oct.addEventListener('change', apply);
      return h('div', { class: 'tabed__str' }, h('span', { class: 'label' }, `CORDE ${s + 1}`), pc, oct);
    }));
    sigN.value = tab.timeSig[0]; sigD.value = String(tab.timeSig[1]); capoInput.value = tab.capo || 0; bpmInput.value = tab.tempo;
  }

  // transport
  function toggleTransport() {
    const st = player.state();
    if (st.playing) player.pause();
    else if (st.paused || st.loop) player.play(null);
    else player.play(S.cur.mi > 0 ? S.cur.mi : null);
  }
  const playBtn = btn('LECTURE', 'Lecture / pause (Espace)', toggleTransport, { ic: 'play', cls: 'btn--solid' });
  const stopBtn = btn('ARRÊT', 'Arrêt', () => { player.stop(); clearPlayMarks(); }, { ic: 'stop' });
  const speedSel = h('select', { 'aria-label': 'Vitesse de lecture', onchange: (e) => player.set({ speed: Number(e.target.value) / 100 }) }, SPEEDS.map((v) => h('option', { value: v, selected: v === 100 }, `${v} %`)));
  const loopBtn = btn('BOUCLE', 'Boucler les mesures sélectionnées (B)', () => { const on = !player.state().loop; player.set({ loop: on ? { from: selRange()[0], to: selRange()[1] } : null }); syncRack(); }, { ic: 'loop', pressed: false });
  const metroBtn = btn('MÉTRONOME', 'Métronome', () => { player.set({ metronome: !player.state().metronome }); syncRack(); }, { ic: 'metronome', pressed: false });
  const countBtn = btn('COMPTE', 'Une mesure de compte avant de jouer', () => { player.set({ countIn: !player.state().countIn }); syncRack(); }, { pressed: false });
  const followBtn = btn('SUIVRE', 'Défilement automatique', () => { S.follow = !S.follow; followBtn.setAttribute('aria-pressed', String(S.follow)); }, { pressed: true });
  const instSel = h('select', { 'aria-label': 'Instrument de lecture', onchange: (e) => { S.instrument = e.target.value; player.set({ instrument: S.instrument }); } }, INSTRUMENTS.map((i) => h('option', { value: i.id }, i.label)));
  const prevBar = btn('', 'Mesure précédente', () => barStep(-1), { ic: 'arrow', cls: 'btn--flip' });
  const nextBar = btn('', 'Mesure suivante', () => barStep(1), { ic: 'arrow' });
  prevBar.setAttribute('aria-label', 'Mesure précédente'); nextBar.setAttribute('aria-label', 'Mesure suivante');
  const clock = h('span', { class: 'tabed__clock' }, '0:00');
  function barStep(d) { const mi = Math.max(0, Math.min(tab.measures.length - 1, S.cur.mi + d)); moveCursor(mi, 0, undefined, { hear: false }); if (player.state().loop) player.set({ loop: { from: mi, to: mi } }); else if (player.state().playing) player.play(mi); }
  function syncRack() {
    const st = player.state();
    playBtn.querySelector('span').textContent = st.playing ? 'PAUSE' : 'LECTURE';
    playBtn.replaceChild(icon(st.playing ? 'pause' : 'play', { size: 16 }), playBtn.querySelector('svg'));
    loopBtn.setAttribute('aria-pressed', String(!!st.loop)); metroBtn.setAttribute('aria-pressed', String(st.metronome)); countBtn.setAttribute('aria-pressed', String(st.countIn));
    root.classList.toggle('is-playing', st.playing);
    if (st.playing) startRaf(); else { stopRaf(); }
  }
  let raf = 0;
  function startRaf() { if (!raf) raf = requestAnimationFrame(frame); }
  function stopRaf() { cancelAnimationFrame(raf); raf = 0; playhead.hidden = true; }
  function clearPlayMarks() { if (playing) { els[playing.mi]?.querySelector(`.tb[data-bi="${playing.bi}"]`)?.classList.remove('is-playing'); playing = null; } playhead.hidden = true; }
  function frame() {
    raf = 0;
    if (!player.state().playing) return;
    const w = player.where();
    if (w && els[w.mi]) {
      const el = els[w.mi];
      const L = measureLayout(tab, w.mi);
      if (w.bi >= 0 && L.xs[w.bi]) {
        const c = L.xs[w.bi];
        const x = el.offsetLeft + c.x + w.frac * c.w;
        playhead.hidden = false;
        playhead.style.left = `${x}px`; playhead.style.top = `${el.offsetTop + TOP - 14}px`; playhead.style.height = `${LH * (L.nS - 1) + 28}px`;
        if (!playing || playing.mi !== w.mi || playing.bi !== w.bi) {
          clearPlayMarks();
          el.querySelector(`.tb[data-bi="${w.bi}"]`)?.classList.add('is-playing');
          playing = { mi: w.mi, bi: w.bi };
          if (S.follow) followTo(x, el.offsetTop);
        }
      } else playhead.hidden = true;
      const total = player.plan?.total || 0;
      clock.textContent = `${w.countIn ? 'COMPTE' : fmtClock(Math.max(0, w.t))} / ${fmtClock(total)} · M${w.mi + 1}`;
    }
    raf = requestAnimationFrame(frame);
  }
  function followTo(x, top) {
    const sc = scroller;
    if (x < sc.scrollLeft + 40 || x > sc.scrollLeft + sc.clientWidth - 120) sc.scrollLeft = Math.max(0, x - 80);
    if (top < sc.scrollTop || top + 140 > sc.scrollTop + sc.clientHeight) sc.scrollTop = Math.max(0, top - 10);
  }
  function ensureVisible(el) {
    if (!el) return;
    const sc = scroller;
    if (el.offsetLeft < sc.scrollLeft || el.offsetLeft + el.offsetWidth > sc.scrollLeft + sc.clientWidth) sc.scrollLeft = Math.max(0, el.offsetLeft - 20);
    if (el.offsetTop < sc.scrollTop || el.offsetTop + el.offsetHeight > sc.scrollTop + sc.clientHeight) sc.scrollTop = Math.max(0, el.offsetTop - 8);
  }

  // outils
  const DUR_LABEL = { w: '1', h: '1/2', q: '1/4', e: '1/8', s: '1/16', t: '1/32' };
  const durBtns = DUR_BASES.map(([id, v, lab]) => [v, btn(DUR_LABEL[id], `${lab[0]}${lab.slice(1).toLowerCase()} (touches [ et ] pour changer)`, () => setBaseDur(v), { pressed: false })]);
  const dotBtn = btn('•', 'Pointée (.)', () => { S.dotted = !S.dotted; if (S.dotted) S.tuplet = false; S.dur = computeDurFromBase(); applyDurationToCursor(); syncTools(); }, { pressed: false });
  const tripBtn = btn('3', 'Triolet (,)', () => { S.tuplet = !S.tuplet; if (S.tuplet) S.dotted = false; S.dur = computeDurFromBase(); applyDurationToCursor(); syncTools(); }, { pressed: false });
  function computeDurFromBase() { const b = S.base || 24; let d = b; if (S.dotted) d = b * 1.5; else if (S.tuplet) d = (b * 2) / 3; return T.VALID_DURS.includes(d) ? d : b; }
  S.base = 24;
  const techBtns = Object.fromEntries(Object.entries(TECH).map(([id, t]) => [id, btn(t.label, t.title, () => toggleTech(id), { pressed: false, cls: 'btn--tech' })]));
  const autoBtn = btn('AVANCE AUTO', 'Passer au temps suivant après chaque note', () => { S.auto = !S.auto; syncTools(); }, { pressed: true });
  const listenBtn = btn('ÉCOUTE', 'Entendre chaque note posée', (e) => { S.listen = !S.listen; e.currentTarget.setAttribute('aria-pressed', String(S.listen)); }, { pressed: true });
  const undoBtn = btn('ANNULER', 'Annuler (Ctrl+Z)', undo, { ic: 'undo' });
  const redoBtn = btn('RÉTABLIR', 'Rétablir (Ctrl+Maj+Z)', redo, { ic: 'redo' });
  const selInfo = h('span', { class: 'tabed__sel' });
  const pasteBtn = btn('COLLER', 'Coller au curseur (Ctrl+V)', pasteAtCursor, { ic: 'copy' });
  const viewBtn = btn('VUE', 'Alterner page / ligne', () => { S.view = S.view === 'page' ? 'line' : 'page'; flow.classList.toggle('tabflow--line', S.view === 'line'); });

  const keypad = h('div', { class: 'tabed__keypad', role: 'group', 'aria-label': 'Pavé des cases' },
    Array.from({ length: 25 }, (_, f) => h('button', { type: 'button', class: 'btn btn--key', 'data-fret': f, onclick: () => { cancelAdvance(); S.digit = ''; setFret(f); if (S.auto) step(1); } }, String(f))),
    h('button', { type: 'button', class: 'btn btn--key', title: 'Note étouffée', onclick: () => { cancelAdvance(); edit((t) => { const beat = t.measures[S.cur.mi].beats[S.cur.bi]; if (beat.rest && beat.dur !== S.dur) T.setBeatDur(t, S.cur.mi, S.cur.bi, S.dur); T.setNote(t, S.cur.mi, S.cur.bi, S.cur.s, 0, { mute: true }); }); if (S.auto) step(1); } }, 'x'),
    h('button', { type: 'button', class: 'btn btn--key', title: 'Effacer', 'aria-label': 'Effacer la note', onclick: removeAtCursor }, '⌫'),
    h('button', { type: 'button', class: 'btn btn--key', title: 'Silence', onclick: toggleRest }, 'Z'));

  // exports
  const exportLog = h('div', { class: 'tabed__log', role: 'status' });
  const logExport = (what, name, warnings) => { exportLog.replaceChildren(h('p', null, h('b', null, `${what} → ${name}`)), warnings.length ? h('div', null, h('p', { class: 'label' }, 'NON CONSERVÉ DANS CE FORMAT'), h('ul', null, warnings.map((w) => h('li', null, w)))) : h('p', { class: 'muted' }, 'Rien de perdu : tout ce que contient la tablature est représenté dans ce format.')); };
  const base = () => slug(tab.title || fileBase);
  const T_EXPORTS = [
    ['TXT', () => { const txt = toText(tab); download(`${base()}.txt`, txt, 'text/plain;charset=utf-8'); logExport('TAB TEXTE', `${base()}.txt`, ['Les durées sont portées par la ligne de rythme sous la tablature.']); }],
    ['MIDI', () => { const r = toMidi(tab); download(`${base()}.mid`, new Blob([r.bytes], { type: 'audio/midi' })); logExport('MIDI', `${base()}.mid`, r.warnings); }],
    ['MUSICXML', () => { const r = toMusicXML(tab); download(`${base()}.musicxml`, r.xml, 'application/vnd.recordare.musicxml+xml'); logExport('MUSICXML', `${base()}.musicxml`, r.warnings); }],
    ['PDF', () => { const r = toPDF(tab); download(`${base()}.pdf`, new Blob([r.bytes], { type: 'application/pdf' })); logExport('PDF', `${base()}.pdf`, ['Le PDF est un document de lecture : il ne peut pas être réimporté (utilise MusicXML ou TXT pour échanger).']); }],
    ['WAV', () => exportAudio('wav')],
    ['AIFF', () => exportAudio('aiff')],
  ];
  function exportAudio(kind) {
    const sr = 44100;
    const { events } = noteEvents(tab, { speed: 1 });
    if (!events.length) { toast('Aucune note à exporter.', { error: true }); return; }
    const pcm = renderEvents(events, sr, { instrument: S.instrument });
    const bytes = kind === 'wav' ? encodeWav([pcm], sr, { bits: 24 }) : encodeAiff([pcm], sr, { bits: 24 });
    const name = `${base()}.${kind}`;
    download(name, new Blob([bytes], { type: kind === 'wav' ? 'audio/wav' : 'audio/aiff' }));
    logExport(`AUDIO ${kind.toUpperCase()} 24 bits / 44,1 kHz mono`, name, ['Rendu de la tablature par synthèse de corde pincée (aide à l’écoute) : ce n’est ni ton jeu ni un ampli. Pour travailler dans Logic, exporte plutôt le MIDI.']);
  }
  const fileIn = h('input', { type: 'file', accept: '.txt,.xml,.musicxml,.mxl,text/plain,application/xml', hidden: true, 'aria-label': 'Importer une tablature', onchange: async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) await importFile(f); } });
  async function importFile(file) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const isXml = /\.(xml|musicxml|mxl)$/i.test(file.name) || (bytes[0] === 0x50 && bytes[1] === 0x4b) || new TextDecoder().decode(bytes.subarray(0, 200)).includes('score-partwise');
      let res;
      if (isXml) res = fromMusicXML(await xmlFromFile(bytes, unzip), { title: file.name.replace(/\.[^.]+$/, '') });
      else res = fromAscii(new TextDecoder().decode(bytes), { tempo: tab.tempo, title: file.name.replace(/\.[^.]+$/, '') });
      const empty = T.isEmptyTab(tab);
      if (!empty && !(await confirmBox({ title: 'IMPORTER', message: `Remplacer la tablature actuelle par « ${res.tab.title} » (${res.tab.measures.length} mesures) ? Tu pourras annuler.`, confirmLabel: 'REMPLACER' }))) return;
      pushHistory(); tab = res.tab; S.cur = { mi: 0, bi: 0, s: Math.min(2, tab.tuning.length - 1) }; S.sel = { a: 0, b: 0 };
      rebuildNeck(); buildSetup(); changed('all'); player.invalidate();
      exportLog.replaceChildren(h('p', null, h('b', null, `IMPORT ← ${file.name} : ${tab.measures.length} mesures, ${tab.tuning.length} cordes`)), res.warnings.length ? h('div', null, h('p', { class: 'label' }, 'À VÉRIFIER APRÈS IMPORT'), h('ul', null, res.warnings.map((w) => h('li', null, w)))) : h('p', { class: 'muted' }, 'Import sans réserve.'));
      toast(`Importé : ${tab.measures.length} mesures`, { ms: 2500 });
    } catch (err) { toast(`Import impossible : ${err.message}`, { error: true }); }
  }
  const preview = h('pre', { class: 'tabpre', tabindex: 0 });
  const stat = h('span', { class: 'tabed__stat' });
  function stats() { const s = T.tabStats(tab); stat.textContent = `${s.measures} MESURES · ${s.notes} NOTES · ${fmtClock(s.seconds)} À ${tab.tempo} BPM`; }

  const neckWrap = h('div', { class: 'fbwrap tabed__neck' });
  const rootSel = h('select', { 'aria-label': 'Tonique de la gamme', onchange: (e) => { S.scale.root = e.target.value; nk.setScale({ pcs: scalePcs(), rootPc: S.scale.root === '' ? null : Number(S.scale.root) }); } }, h('option', { value: '' }, 'AUCUNE GAMME'), NOTE_PC.map((n, i) => h('option', { value: i }, n)));
  const scaleSel = h('select', { 'aria-label': 'Gamme', onchange: (e) => { S.scale.key = e.target.value; nk.setScale({ pcs: scalePcs() }); } }, Object.entries(SCALES).map(([k, v]) => h('option', { value: k }, v.label)));
  const labSel = h('select', { 'aria-label': 'Étiquettes', onchange: (e) => { S.scale.labels = e.target.value; nk.setScale({ labels: e.target.value }); } }, h('option', { value: 'note' }, 'NOTES'), h('option', { value: 'interval' }, 'INTERVALLES'), h('option', { value: 'fret' }, 'CASES'), h('option', { value: 'none' }, 'RIEN'));
  rebuildNeck();
  buildSetup();

  const setupDetails = h('details', { class: 'tabed__setup' }, h('summary', null, 'ACCORDAGE · CORDES · TEMPO · CHIFFRAGE'),
    h('div', { class: 'tabed__grid' },
      h('label', { class: 'field' }, h('span', { class: 'label' }, 'TITRE'), nameInput),
      h('label', { class: 'field' }, h('span', { class: 'label' }, 'TEMPO (BPM)'), bpmInput),
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'CHIFFRAGE'), h('div', { class: 'row', style: { flexWrap: 'nowrap' } }, sigN, h('span', null, '/'), sigD)),
      h('label', { class: 'field' }, h('span', { class: 'label' }, 'NOMBRE DE CORDES'), stringsSel),
      h('label', { class: 'field' }, h('span', { class: 'label' }, 'ACCORDAGE'), presetSel),
      h('label', { class: 'field' }, h('span', { class: 'label' }, 'CAPO'), capoInput),
      h('label', { class: 'field' }, h('span', { class: 'label' }, 'CHANGEMENT D’ACCORDAGE'), tuneMode)),
    h('p', { class: 'label', style: { marginTop: '12px' } }, 'ACCORDAGE LIBRE — CORDE PAR CORDE (de l’aiguë au grave)'), stringRow,
    h('div', { class: 'btn-row', style: { marginTop: '12px' } }, h('span', { class: 'label' }, 'TRANSPOSER LES CASES'), ...[[-12, '−12'], [-1, '−1'], [1, '+1'], [12, '+12']].map(([n, l]) => btn(l, `Transposer de ${l} demi-tons`, () => transposeBy(n)))));

  const practice = h('details', { class: 'tabed__practice' }, h('summary', null, 'TRAVAIL LENT — RAMPE DE VITESSE'),
    h('p', { class: 'muted' }, 'Sélectionne les mesures à travailler, active BOUCLE : la vitesse monte toute seule à chaque série de tours.'),
    h('div', { class: 'tabed__grid' },
      h('label', { class: 'field' }, h('span', { class: 'label' }, 'DÉPART (%)'), h('input', { type: 'number', min: 20, max: 100, value: S.ramp.from, onchange: (e) => { S.ramp.from = Math.max(20, Math.min(100, Number(e.target.value) || 50)); } })),
      h('label', { class: 'field' }, h('span', { class: 'label' }, 'PAS (+%)'), h('input', { type: 'number', min: 1, max: 25, value: S.ramp.step, onchange: (e) => { S.ramp.step = Math.max(1, Math.min(25, Number(e.target.value) || 5)); } })),
      h('label', { class: 'field' }, h('span', { class: 'label' }, 'TOURS PAR PALIER'), h('input', { type: 'number', min: 1, max: 16, value: S.ramp.every, onchange: (e) => { S.ramp.every = Math.max(1, Math.min(16, Number(e.target.value) || 2)); } }))),
    btn('LANCER LE TRAVAIL LENT', 'Boucle sur la sélection, vitesse de départ, montée automatique', (e) => { S.ramp.on = true; speedSel.value = String(nearestSpeed(S.ramp.from)); player.set({ speed: S.ramp.from / 100, loop: { from: selRange()[0], to: selRange()[1] }, countIn: true }); player.stop(); player.play(); toast(`Boucle mesures ${selRange()[0] + 1}–${selRange()[1] + 1} à ${S.ramp.from} %`, { ms: 2200 }); void e; }, { ic: 'loop', cls: 'btn--solid' }),
    btn('ARRÊTER LA RAMPE', 'Désactive la montée automatique', () => { S.ramp.on = false; toast('Rampe arrêtée', { ms: 1500 }); }));

  const previewDetails = h('details', { class: 'tabed__preview', ontoggle: (e) => { if (e.target.open) preview.textContent = toText(tab); } }, h('summary', null, 'APERÇU TEXTE (copiable)'), preview,
    h('div', { class: 'btn-row' }, btn('COPIER', 'Copier la tablature texte', async () => { try { await navigator.clipboard.writeText(toText(tab)); toast('Copié', { ms: 1400 }); } catch { toast('Copie refusée par le navigateur : utilise l’export TXT.', { error: true }); } })));

  root.append(
    h('div', { class: 'tabed__rack', role: 'toolbar', 'aria-label': 'Lecture' },
      playBtn, stopBtn, prevBar, nextBar, h('label', { class: 'tabed__inline' }, h('span', { class: 'label' }, 'VITESSE'), speedSel), loopBtn, metroBtn, countBtn, followBtn, h('label', { class: 'tabed__inline' }, h('span', { class: 'label' }, 'SON'), instSel), clock),
    scroller,
    h('div', { class: 'tabed__bar' }, status, stat),
    h('div', { class: 'tabed__tools', role: 'toolbar', 'aria-label': 'Édition' },
      h('div', { class: 'tabed__grp' }, h('span', { class: 'label' }, 'DURÉE'), ...durBtns.map(([, b]) => b), dotBtn, tripBtn),
      h('div', { class: 'tabed__grp' }, h('span', { class: 'label' }, 'TECHNIQUES'), ...Object.values(techBtns), btn('BARRÉ', 'Barré sur ce temps', toggleBarre, { cls: 'btn--tech' }), btn('NOM', 'Nom d’accord au-dessus du temps', chordLabel, { cls: 'btn--tech' })),
      h('div', { class: 'tabed__grp' }, h('span', { class: 'label' }, 'SAISIE'), btn('SILENCE', 'Silence (Z)', toggleRest), btn('EFFACER', 'Effacer la note (⌫)', removeAtCursor, { ic: 'trash' }), btn('INSÉRER', 'Insérer un temps', insertBeatAt, { ic: 'plus' }), autoBtn, listenBtn, undoBtn, redoBtn)),
    keypad,
    h('div', { class: 'tabed__neckbar' }, h('span', { class: 'label' }, 'MANCHE — touche une case pour poser la note au curseur'), rootSel, scaleSel, labSel),
    neckWrap,
    h('details', { class: 'tabed__more' }, h('summary', null, 'MESURES ET STRUCTURE'),
      h('div', { class: 'tabed__tools tabed__tools--flat' },
      h('div', { class: 'tabed__grp' }, h('span', { class: 'label' }, 'TEMPS'), btn('COUPER', 'Couper le temps en deux', splitBeatAt)),
      h('div', { class: 'tabed__grp' }, h('span', { class: 'label' }, 'MESURES'), selInfo, btn('COPIER', 'Copier (Ctrl+C)', copySel, { ic: 'copy' }), pasteBtn, btn('DUPLIQUER', 'Dupliquer après la sélection', duplicateSel), btn('INSÉRER', 'Insérer une mesure vide après', insertAfter, { ic: 'plus' }), btn('AVANT', 'Insérer une mesure vide avant', insertBefore), btn('VIDER', 'Vider la sélection', clearSel), btn('SUPPR.', 'Supprimer les mesures', deleteSel, { ic: 'trash' }), btn('◀', 'Déplacer à gauche', () => moveSel(-1)), btn('▶', 'Déplacer à droite', () => moveSel(1))),
      h('div', { class: 'tabed__grp' }, h('span', { class: 'label' }, 'STRUCTURE'), btn('REPRISE', 'Reprise sur la sélection', toggleRepeat), btn('× N', 'Nombre de passages', cycleRepeatCount), btn('VOLTA 1', 'Première fin', () => toggleEnding(1)), btn('VOLTA 2', 'Seconde fin', () => toggleEnding(2)), btn('SECTION', 'Nommer la sélection (Intro, Riff A, Breakdown…)', sectionPrompt), btn('TEMPO', 'Changement de tempo ici', tempoPrompt), btn('CHIFFRAGE', 'Changement de signature ici', sigPrompt), viewBtn))),
    practice, setupDetails, previewDetails,
    h('details', { class: 'tabed__keys' }, h('summary', null, 'RACCOURCIS CLAVIER'),
      h('div', { class: 'tabed__hint' }, 'ESPACE lecture · ← → temps · ↑ ↓ corde · 0-9 case · ⌫ effacer · Z silence · [ ] durée · . pointée · , triolet · H P B / V M X G T L O E techniques · Ctrl+C/V mesures · Ctrl+Z annuler')),
    h('div', { class: 'tabed__exports' }, h('span', { class: 'label' }, 'EXPORTER'), ...T_EXPORTS.map(([l, fn]) => btn(l, `Exporter en ${l}`, () => { try { fn(); } catch (e) { toast(`Export impossible : ${e.message}`, { error: true }); } }, { ic: 'download' })), btn('IMPORTER', 'Importer TXT / MusicXML / MXL', () => fileIn.click(), { ic: 'upload' }), fileIn),
    exportLog);

  // ---------- événements ----------
  scroller.addEventListener('pointerdown', (e) => {
    const svgEl = e.target.closest('svg.tm');
    if (!svgEl) return;
    const mi = Number(svgEl.dataset.mi);
    const r = svgEl.getBoundingClientRect();
    const L = measureLayout(tab, mi);
    const hit = hitTest(tab, mi, ((e.clientX - r.left) * L.width) / r.width, ((e.clientY - r.top) * L.height) / r.height);
    root.focus({ preventScroll: true });
    cancelAdvance();
    if (hit.region === 'head') {
      const prev = [S.cur.mi, ...rangeList(selRange())];
      if (e.shiftKey) S.sel.b = mi; else { S.sel.a = S.sel.b = mi; }
      S.cur = { mi, bi: e.shiftKey ? S.cur.bi : 0, s: S.cur.s }; clampCursor();
      for (const i of new Set([...prev, mi, ...rangeList(selRange())])) drawMeasure(i);
      syncTools();
      if (player.state().loop) player.set({ loop: { from: selRange()[0], to: selRange()[1] } });
      return;
    }
    moveCursor(mi, hit.bi, hit.region === 'staff' ? hit.s : undefined, { extend: e.shiftKey });
    if (player.state().loop && !e.shiftKey) player.set({ loop: { from: mi, to: mi } });
  });
  root.addEventListener('keydown', (e) => {
    if (e.target.closest('input, select, textarea, dialog')) return;
    if (e.target.closest('button') && (e.key === ' ' || e.key === 'Enter')) return;
    const k = e.key;
    const mod = e.ctrlKey || e.metaKey;
    let used = true;
    if (mod && k.toLowerCase() === 'z') (e.shiftKey ? redo : undo)();
    else if (mod && k.toLowerCase() === 'y') redo();
    else if (mod && k.toLowerCase() === 'c') copySel();
    else if (mod && k.toLowerCase() === 'v') pasteAtCursor();
    else if (mod && k.toLowerCase() === 'd') duplicateSel();
    else if (mod || e.altKey) used = false;
    else if (/^[0-9]$/.test(k)) enterDigit(Number(k));
    else if (k === 'ArrowRight') step(1);
    else if (k === 'ArrowLeft') step(-1);
    else if (k === 'ArrowUp') moveCursor(S.cur.mi, S.cur.bi, Math.min(tab.tuning.length - 1, S.cur.s + 1));
    else if (k === 'ArrowDown') moveCursor(S.cur.mi, S.cur.bi, Math.max(0, S.cur.s - 1));
    else if (k === 'PageDown') moveCursor(Math.min(tab.measures.length - 1, S.cur.mi + 1), 0, undefined, { extend: e.shiftKey });
    else if (k === 'PageUp') moveCursor(Math.max(0, S.cur.mi - 1), 0);
    else if (k === 'Home') moveCursor(S.cur.mi, 0);
    else if (k === 'End') moveCursor(S.cur.mi, tab.measures[S.cur.mi].beats.length - 1);
    else if (k === 'Backspace' || k === 'Delete') removeAtCursor();
    else if (k === 'Enter') step(1);
    else if (k === ' ') toggleTransport();
    else if (k === '[' || k === ']') { const i = DUR_BASES.findIndex(([, v]) => v === (S.base || 24)); const j = Math.max(0, Math.min(DUR_BASES.length - 1, i + (k === ']' ? -1 : 1))); setBaseDur(DUR_BASES[j][1]); }
    else if (k === '.') dotBtn.click();
    else if (k === ',') tripBtn.click();
    else if (k.toLowerCase() === 'z') toggleRest();
    else if (TECH_KEYS[k.toLowerCase()]) toggleTech(TECH_KEYS[k.toLowerCase()]);
    else if (k === '/') toggleTech('slide');
    else used = false;
    if (used) e.preventDefault();
  });

  drawAll(); syncTools(); stats();
  return {
    node: root,
    getTab: () => tab,
    setTab(t) { tab = JSON.parse(JSON.stringify(t)); T.normalizeTab(tab); S.cur = { mi: 0, bi: 0, s: Math.min(2, tab.tuning.length - 1) }; S.sel = { a: 0, b: 0 }; rebuildNeck(); buildSetup(); drawAll(); syncTools(); player.invalidate(); },
    destroy() { cancelAdvance(); clearTimeout(invTimer); stopRaf(); player.destroy(); },
    player,
  };
}
