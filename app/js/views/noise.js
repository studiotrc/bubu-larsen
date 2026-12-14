// 02 — RIFF LAB › NOISE GENERATOR : laboratoire de sound design (sources → traitement → modulation → sortie).
// Tout ce qui est affiché vient d'un module qui agit réellement sur le son (définitions de paramètres du moteur, mesures réelles).
// Parcours : 1 point de départ (preset ou tirage) → 2 couches qui s'allument et s'éteignent chacune (son de base, drone, destruction)
// → 3 boutons (macros) → 4 écouter et garder. Un seul bouton JOUER / STOP, toujours visible en haut de l'écran (Échap = STOP).
import { h, fmtDate, fmtDur } from '../lib/dom.js';
import * as db from '../lib/db.js';
import { go, currentQuery } from '../router.js';
import { emptyExperiment } from '../lib/models.js';
import { section, toast, confirmBox, promptBox, selectEl, empty } from '../ui/common.js';
import { storeTake } from '../ui/takes.js';
import { pickFile, saveFile } from '../lib/platform.js';
import { NoiseHost, makeLoop, toWav } from '../noise/host.js';
import { EFFECTS, SOURCES, MACROS, FAMILIES } from '../noise/registry.js';
import { EXTERNAL_DEFS } from '../noise/engine.js';
import { MODULATORS } from '../noise/mod.js';
import { FACTORY_PRESETS } from '../noise/presets.js';
import { randomize } from '../noise/randomize.js';
import { mutate, MUTATION_FAMILIES, MUTATION_LEVELS, lineagePath } from '../noise/mutation.js';
import { noiseToolsPanel } from './noiseTools.js';
import { decodeZone, getZones } from '../audio/zones.js';
import { paramControl, sliderField, drawMeters, spectrogramView, drawScope, drawCurve, modBar, maskEditor } from '../ui/noiseParts.js';

const FAMILY_LABEL = { fuzz: 'DISTORSION', degrade: 'DÉGRADATION', filter: 'FILTRES', time: 'TEMPS / ESPACE', grain: 'GRANULAIRE', feedback: 'FEEDBACK', spectral: 'SPECTRAL', modulation: 'MODULATION', resonance: 'RÉSONANCE' };
const SRC_GROUPS = { bruit: 'BRUITS', texture: 'TEXTURES', tonal: 'TONS / DRONES', externe: 'EXTERNES' };
const DESTROYERS = ['fuzzarch', 'granulardestroyer', 'feedbacklab', 'bitcrusher', 'glitch', 'spectral', 'foldback', 'digital'];
const DRONERS = ['infinitedrone', 'infinitedecay', 'freeze', 'metalreverb', 'reverb', 'pitchshift'];
const DRONE_SRC = ['industrial', 'rumble', 'hum', 'feedback', 'red'];
const MACRO_FR = { grain: 'GRAIN', dirt: 'CRASSE', chaos: 'CHAOS', pressure: 'PRESSION', decay: 'TRAÎNÉE', density: 'DENSITÉ', instability: 'INSTABILITÉ', depth: 'PROFONDEUR' };
const lbl = (o) => o?.label || o?.id;
const toggle = (label, pressed, onToggle, cls = '') => { const b = h('button', { type: 'button', class: `btn btn--sm nz-chip ${cls}`, 'aria-pressed': String(!!pressed), onclick: () => { const nv = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(nv)); onToggle(nv, b); } }, label); return b; };
const iconBtn = (label, title, fn, cls = '') => h('button', { type: 'button', class: `btn btn--sm btn--icon ${cls}`, 'aria-label': title, title, onclick: fn }, label);

async function audioTakes() { return (await db.getAll('blobs')).filter((b) => b.kind === 'audio').sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)); }
async function decodeBlob(blobId, host) {
  const rec = await db.getBlobRec(blobId); if (!rec?.blob) throw new Error('prise introuvable');
  const ctx = host.ctx || new (window.AudioContext || window.webkitAudioContext)(); const buf = await ctx.decodeAudioData(await rec.blob.arrayBuffer());
  const n = Math.min(buf.length, Math.round(buf.sampleRate * 30)); const L = Float32Array.from(buf.getChannelData(0).subarray(0, n)), R = buf.numberOfChannels > 1 ? Float32Array.from(buf.getChannelData(1).subarray(0, n)) : Float32Array.from(L);
  return { L, R, sr: buf.sampleRate, name: rec.name || 'Prise' };
}
const decodeFile = async (file, host) => { const ctx = host.ctx || new (window.AudioContext || window.webkitAudioContext)(); const buf = await ctx.decodeAudioData(await file.arrayBuffer()); const n = Math.min(buf.length, Math.round(buf.sampleRate * 30)); const L = Float32Array.from(buf.getChannelData(0).subarray(0, n)); return { L, R: buf.numberOfChannels > 1 ? Float32Array.from(buf.getChannelData(1).subarray(0, n)) : Float32Array.from(L), sr: buf.sampleRate, name: file.name.replace(/\.[^.]+$/, '') }; };

export async function noiseTool(seed, { focus = 'sound' } = {}) {
  const host = new NoiseHost(); const ui = { locks: new Set(), open: new Set(), lastSeed: null, snaps: {}, render: null, lineage: [], mutSrc: 'current', mutBuf: null };
  let alive = true, raf = 0, saveTimer = 0;
  // --- état initial : expérience ouverte > dernier état > preset d'usine ---
  const last = seed?.state || (await db.getMeta('noise-last', null));
  host.load(last || FACTORY_PRESETS[0].build());
  ui.lineage = (await db.getMeta('noise-lineage', [])) || [];
  const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => db.setMeta('noise-last', host.state).catch(() => {}), 600); };
  host.on((e) => { if (e.type === 'change') persist(); });

  const root = h('div', { class: 'nz stack', style: { gap: '26px' } });
  const live = { mods: new Map(), fx: new Map(), meters: null, spectrum: null, scope: null, status: null };

  // ====== barre principale (niveau 1 : l'essentiel) ======
  const playBtn = h('button', { class: 'btn btn--solid nz-play', type: 'button', 'aria-pressed': 'false' }, '▶ JOUER');
  const status = h('span', { class: 'nz-status mono', role: 'status' }, 'ARRÊTÉ'); live.status = status;
  const setPlayUi = () => { const on = host.running && !host.panicked; playBtn.textContent = on ? '■ STOP' : '▶ JOUER'; playBtn.classList.toggle('is-on', on); playBtn.setAttribute('aria-pressed', String(on)); status.textContent = on ? 'EN LECTURE' : 'ARRÊTÉ'; };
  // STOP coupe net (le moteur reste prêt) ; JOUER reprend aussitôt
  const stop = () => { if (!host.panicked) host.panic(); setPlayUi(); };
  const play = async () => { if (host.panicked) host.resume(); await host.start(); setPlayUi(); if (host.running) loop(); };
  playBtn.onclick = async () => { try { if (host.running && !host.panicked) stop(); else await play(); } catch (e) { toast(`Audio indisponible : ${e.message}`, { error: true }); } };
  const onKey = (e) => { if (e.key === 'Escape' && alive && host.running) stop(); };
  document.addEventListener('keydown', onKey);
  host.on((e) => { if (e.type === 'event' && e.event.type === 'runaway') toast('Le son s’emballait : il a été coupé. ▶ JOUER pour reprendre.', { error: true }); if (e.type === 'panic' || e.type === 'resume' || e.type === 'started') setPlayUi(); });
  const curName = h('span', { class: 'nz-transport__name' }, '');
  const transport = h('div', { class: 'nz-transport', role: 'group', 'aria-label': 'Lecture' }, playBtn, h('div', { class: 'nz-transport__info' }, status, curName), h('span', { class: 'nz-transport__key muted' }, 'Échap = STOP'));


  // ====== presets + aléatoire ======
  const presetSel = h('select', { 'aria-label': 'Preset' }); const presetBox = h('div', { class: 'nz-row' });
  async function fillPresets(selected) {
    const user = (await db.getAll('presets')).filter((p) => p.kind === 'noise').sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const cats = [...new Set(FACTORY_PRESETS.map((p) => p.category))];
    presetSel.replaceChildren(h('option', { value: '' }, '— choisir un preset —'), ...cats.map((c) => h('optgroup', { label: c }, FACTORY_PRESETS.filter((p) => p.category === c).map((p) => h('option', { value: 'f:' + p.id }, p.name)))), user.length ? h('optgroup', { label: 'MES RÉGLAGES' }, user.map((p) => h('option', { value: 'u:' + p.id }, p.name))) : '');
    presetSel.value = selected || ''; presetSel._user = user;
  }
  presetSel.onchange = () => {
    const v = presetSel.value; if (!v) return; const [k, id] = [v[0], v.slice(2)];
    const st = k === 'f' ? FACTORY_PRESETS.find((p) => p.id === id)?.build() : presetSel._user.find((p) => p.id === id)?.state; if (!st) return;
    host.load(st); renderAll(); curName.textContent = presetSel.selectedOptions[0]?.textContent || ''; const d = k === 'f' ? FACTORY_PRESETS.find((p) => p.id === id).desc : ''; if (d) toast(d);
  };
  const seedIn = h('input', { type: 'text', inputmode: 'numeric', placeholder: 'graine (auto)', 'aria-label': 'Graine du tirage aléatoire', class: 'nz-seed' });
  const lockBox = h('details', { class: 'drawer' }, h('summary', null, 'VERROUS DU TIRAGE'), h('div', { class: 'nz-row' }, [['structure', 'STRUCTURE (sources + modules)'], ['mods', 'MODULATION'], ['macros', 'MACROS'], ['master', 'MASTER']].map(([k, l]) => toggle(l, ui.locks.has(k), (on) => (on ? ui.locks.add(k) : ui.locks.delete(k))))), h('p', { class: 'note' }, 'Les sources et modules verrouillés avec leur cadenas, ci-dessous, ne changent jamais.'));
  const rand = (amount) => async () => {
    const sd = Number(seedIn.value) || (Math.floor(Math.random() * 900000) + 100000); ui.lastSeed = sd; seedIn.value = String(sd);
    const r = randomize(host.state, { amount, seed: sd, locks: ui.locks, sr: host.ctx?.sampleRate || 48000 });
    if (r.failed) { toast('Aucun tirage exploitable : réessaie.', { error: true }); return; }
    host.load(r.state); presetSel.value = ''; renderAll(); curName.textContent = `TIRAGE ${sd}`; toast(`Tirage ${amount.toUpperCase()} · graine ${sd}${r.attempts > 1 ? ` · ${r.attempts} essais` : ''}`); seedIn.value = ''; seedIn.placeholder = `dernière : ${sd}`;
  };
  const savePreset = h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => {
    const name = await promptBox({ title: 'SAUVER CE RÉGLAGE', label: 'NOM', value: '', confirmLabel: 'SAUVER' }); if (!name) return;
    const rec = await db.save('presets', { kind: 'noise', name, category: 'UTILISATEUR', state: host.state }); await fillPresets('u:' + rec.id); toast('Réglage sauvegardé.');
  } }, 'SAUVER LE RÉGLAGE');
  const delPreset = h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => {
    const v = presetSel.value; if (!v.startsWith('u:')) { toast('Seuls tes propres réglages peuvent être supprimés.'); return; }
    if (!(await confirmBox({ title: 'SUPPRIMER LE RÉGLAGE', message: 'Il ira dans la corbeille.', confirmLabel: 'SUPPRIMER' }))) return; await db.trash('presets', v.slice(2)); await fillPresets(''); toast('Réglage supprimé.');
  } }, 'SUPPRIMER');
  presetBox.append(presetSel, savePreset, delPreset);
  const randRow = h('div', { class: 'nz-row' }, h('button', { class: 'btn btn--sm', type: 'button', onclick: rand('low') }, 'DOUX'), h('button', { class: 'btn btn--sm', type: 'button', onclick: rand('medium') }, 'MOYEN'), h('button', { class: 'btn btn--sm', type: 'button', onclick: rand('extreme') }, 'EXTRÊME'), seedIn);

  // ====== macros (essentiel) ======
  const macrosBox = h('div', { class: 'nz-macros' });
  function renderMacros() { const st = host.state; macrosBox.replaceChildren(...MACROS.map((m) => { const cur = st.macros.find((x) => x.id === m.id)?.value || 0; return sliderField(MACRO_FR[m.id] || m.label, { min: 0, max: 1, step: 0.01, value: cur, fmt: (v) => `${Math.round(v * 100)} %`, onChange: (v) => host.call('setMacro', m.id, v) }); })); }

  // ====== zone 1 : sources ======
  const srcBox = h('div', { class: 'stack' }); const srcAdd = h('select', { 'aria-label': 'Ajouter une source' });
  function fillSrcAdd() { srcAdd.replaceChildren(h('option', { value: '' }, '+ AJOUTER UNE SOURCE'), ...Object.entries(SRC_GROUPS).map(([g, l]) => h('optgroup', { label: l }, [...Object.values(SOURCES), ...Object.values(EXTERNAL_DEFS)].filter((d) => d.group === g).map((d) => h('option', { value: d.id }, d.label))))); }
  srcAdd.onchange = () => { if (!srcAdd.value) return; const id = host.call('addSource', srcAdd.value, {}); ui.open.add(id); srcAdd.value = ''; renderSources(); };
  function paramGrid(id, def, base, { skip = [] } = {}) { return h('div', { class: 'nz-grid' }, def.params.filter((p) => !skip.includes(p.id)).map((p) => paramControl(p, base[p.id] ?? p.def, (v) => host.call('setParam', id, p.id, v)))); }
  function sourceCard(s) {
    const def = SOURCES[s.type] || EXTERNAL_DEFS[s.type]; const lvlDef = def.params.find((p) => p.id === 'level'); const open = ui.open.has(s.id);
    const body = h('div', { class: 'nz-card__body', hidden: !open });
    const extra = [];
    if (s.type === 'sample') extra.push(h('div', { class: 'btn-row' }, h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { const f = await pickFile('audio/*,.wav,.mp3,.m4a,.aac,.ogg,.flac'); if (!f) return; try { const d = await decodeFile(f, host); host.loadSample(s.id, d); toast(`« ${d.name} » chargé (${fmtDur(d.L.length / d.sr)}).`); } catch (e) { toast(`Fichier illisible : ${e.message}`, { error: true }); } } }, 'IMPORTER UN FICHIER'), h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => {
      const takes = await audioTakes(); if (!takes.length) { toast('Aucune prise dans le VAULT pour l’instant.'); return; }
      const sel = h('select', null, takes.map((t) => h('option', { value: t.id }, `${t.name || 'Prise'} · ${fmtDate(t.createdAt)}`))); const ok = await confirmBox({ title: 'PRISE DU VAULT', message: sel, confirmLabel: 'CHARGER' }); if (!ok) return;
      try { const d = await decodeBlob(sel.value, host); host.loadSample(s.id, d); toast(`« ${d.name} » chargé.`); } catch (e) { toast(`Lecture impossible : ${e.message}`, { error: true }); } } }, 'PRISE DU VAULT')));
    if (s.type === 'mic') extra.push(h('div', { class: 'btn-row' }, h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { try { await host.startMic(); setPlayUi(); loop(); toast('Micro actif. Attention au larsen : baisse le niveau avant de monter le gain.'); } catch (e) { toast(`Micro refusé ou absent : ${e.message}`, { error: true }); } } }, 'ACTIVER LE MICRO'), h('button', { class: 'btn btn--sm', type: 'button', onclick: () => host.stopMic() }, 'COUPER LE MICRO')));
    const head = h('div', { class: 'nz-card__head' }, toggle(s.on ? 'ON' : 'OFF', s.on, (on, b) => { b.textContent = on ? 'ON' : 'OFF'; host.call('setSource', s.id, { on }); }, 'nz-onoff'), h('strong', { class: 'nz-card__name' }, def.label),
      h('div', { class: 'nz-card__lvl' }, sliderField('Niveau', { min: lvlDef.min, max: lvlDef.max, step: 0.5, value: s.params.level ?? lvlDef.def, unit: 'dB', onChange: (v) => host.call('setParam', s.id, 'level', v) })),
      toggle('RÉGLAGES', open, (on) => { on ? ui.open.add(s.id) : ui.open.delete(s.id); body.hidden = !on; }, 'nz-open'), toggle('VERROU', ui.locks.has(s.id), (on) => (on ? ui.locks.add(s.id) : ui.locks.delete(s.id)), 'nz-lock'), iconBtn('✕', 'Retirer cette source', () => { host.call('removeSource', s.id); renderAll(); }));
    body.append(...extra, paramGrid(s.id, def, s.params, { skip: ['level'] }));
    return h('div', { class: 'panel nz-card' }, head, body);
  }
  function renderSources() { const st = host.state; srcBox.replaceChildren(...(st.sources.length ? st.sources.map(sourceCard) : [empty('AUCUNE SOURCE', 'Ajoute un bruit, un drone ou importe un son : sans source, il n’y a rien à traiter.')])); }

  // ====== zone 2 : traitement ======
  const chainBox = h('div', { class: 'stack' }); const fxAdd = h('select', { 'aria-label': 'Ajouter un module' });
  function fillFxAdd() { fxAdd.replaceChildren(h('option', { value: '' }, '+ AJOUTER UN MODULE'), ...FAMILIES.map((f) => h('optgroup', { label: FAMILY_LABEL[f] }, Object.values(EFFECTS).filter((d) => d.family === f).map((d) => h('option', { value: d.id }, d.label))))); }
  const addFx = (type) => { const id = host.call('addFx', type, {}); ui.open.add(id); renderChain(); renderMods(); return id; };
  fxAdd.onchange = () => { if (fxAdd.value) addFx(fxAdd.value); fxAdd.value = ''; };
  function fxExtras(f, def) {
    const out = [];
    if (f.type === 'feedbacklab') {
      const gauge = h('div', { class: 'nz-gauge', 'aria-hidden': 'true' }, h('i')); live.fx.set(f.id, (v) => { if (!v) return; const i = gauge.firstChild; i.style.width = Math.min(100, (v.level / Math.max(1e-6, v.ceiling)) * 100) + '%'; gauge.classList.toggle('is-guard', v.guard < 0.95); });
      const snapBtns = [1, 2, 3].map((n) => h('div', { class: 'btn-row' }, h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { const s = await host.nodeAsk(f.id, 'snapshot'); if (s) { ui.snaps[n] = s; toast(`Boucle ${n} mémorisée.`); } else toast('Instantané indisponible.', { error: true }); } }, `MÉMORISER ${n}`), h('button', { class: 'btn btn--sm', type: 'button', onclick: () => { const s = ui.snaps[n]; if (!s) { toast('Emplacement vide.'); return; } host.nodeCall(f.id, 'restore', s); for (const [k, v] of Object.entries(s.p)) host.call('setParam', f.id, k, v); renderChain(); } }, `RAPPELER ${n}`)));
      out.push(h('div', { class: 'stack nz-fb' }, h('div', { class: 'btn-row' },
        h('button', { class: 'btn btn--solid btn--sm', type: 'button', onclick: () => host.nodeCall(f.id, 'trigger', 1) }, 'EXCITER'),
        toggle('FIGER', !!f.params.freeze, (on) => host.call('setParam', f.id, 'freeze', on ? 1 : 0)),
        h('button', { class: 'btn btn--sm', type: 'button', onclick: () => host.nodeCall(f.id, 'stop') }, 'STOP BOUCLE'), h('button', { class: 'btn btn--sm', type: 'button', onclick: () => host.nodeCall(f.id, 'resume') }, 'RELANCER'), h('button', { class: 'btn btn--sm', type: 'button', onclick: () => host.nodeCall(f.id, 'kill') }, 'VIDER')),
        h('div', { class: 'label' }, 'NIVEAU DE BOUCLE (le trait rose = plafond ; rouge = garde d’emballement actif)'), gauge, h('details', { class: 'drawer' }, h('summary', null, 'MÉMOIRES DE BOUCLE (cette session)'), h('div', { class: 'stack' }, snapBtns)))); }
    if (f.type === 'spectral') { const ed = maskEditor({ mask: ui.mask?.[f.id], onChange: (m) => { (ui.mask ||= {})[f.id] = m; host.nodeCall(f.id, 'setMask', Array.from(m)); }, getMag: () => live.fx.get(f.id + ':mag')?.() }); live.fx.set(f.id, (v) => { live.fx.set(f.id + ':mag', () => v?.mag); ed.redraw(); }); out.push(ed); }
    if (EFFECTS[f.type].family === 'fuzz' && f.type !== 'fuzzarch') { const cv = h('canvas', { class: 'nz-curve', width: 160, height: 90, 'aria-label': 'Courbe de transfert' }); live.fx.set(f.id, (v) => v?.curve && drawCurve(cv, v.curve)); out.push(h('div', { class: 'stack' }, h('div', { class: 'label' }, 'COURBE DE TRANSFERT (réelle)'), cv)); }
    if (f.type === 'fuzzarch') { const t = h('p', { class: 'note mono' }, ''); live.fx.set(f.id, (v) => { t.textContent = v?.stages?.length ? 'CHAÎNE : ' + v.stages.map((s) => EFFECTS[s].label).join(' → ') : 'AUCUN ÉTAGE ACTIF'; }); out.push(t); }
    return out;
  }
  function fxCard(f, i, n) {
    const def = EFFECTS[f.type]; const open = ui.open.has(f.id); const body = h('div', { class: 'nz-card__body', hidden: !open });
    const head = h('div', { class: 'nz-card__head' },
      h('div', { class: 'nz-move' }, iconBtn('↑', 'Monter ce module', () => { host.call('moveFx', f.id, i - 1); renderChain(); }, i === 0 ? 'is-off' : ''), iconBtn('↓', 'Descendre ce module', () => { host.call('moveFx', f.id, i + 1); renderChain(); }, i === n - 1 ? 'is-off' : '')),
      toggle(f.on ? 'ON' : 'OFF', f.on, (on, b) => { b.textContent = on ? 'ON' : 'OFF'; host.call('setFx', f.id, { on }); }, 'nz-onoff'), h('strong', { class: 'nz-card__name' }, def.label, f.par ? h('em', { class: 'nz-par' }, ' ∥ parallèle') : ''),
      toggle('PARALLÈLE', f.par, (on) => { host.call('setFx', f.id, { par: on }); renderChain(); }, 'nz-par-btn'), toggle('RÉGLAGES', open, (on) => { on ? ui.open.add(f.id) : ui.open.delete(f.id); body.hidden = !on; }, 'nz-open'),
      toggle('VERROU', ui.locks.has(f.id), (on) => (on ? ui.locks.add(f.id) : ui.locks.delete(f.id)), 'nz-lock'), iconBtn('✕', 'Retirer ce module', () => { host.call('removeFx', f.id); renderChain(); renderMods(); }));
    const levels = h('div', { class: 'nz-grid nz-levels' }, sliderField('Entrée', { min: -24, max: 24, step: 0.5, value: f.inDb, unit: 'dB', onChange: (v) => host.call('setFx', f.id, { inDb: v }) }), sliderField(f.par ? 'Niveau de la branche' : 'Dry / Wet du module', { min: 0, max: 1, step: 0.01, value: f.mix, fmt: (v) => `${Math.round(v * 100)} %`, onChange: (v) => host.call('setFx', f.id, { mix: v }) }), sliderField('Sortie', { min: -24, max: 24, step: 0.5, value: f.outDb, unit: 'dB', onChange: (v) => host.call('setFx', f.id, { outDb: v }) }));
    body.append(...fxExtras(f, def), paramGrid(f.id, def, f.params), h('details', { class: 'drawer' }, h('summary', null, 'NIVEAUX DU MODULE'), levels));
    return h('div', { class: 'panel nz-card' + (f.on ? '' : ' is-bypassed') }, head, body);
  }
  function renderChain() { live.fx.clear(); const st = host.state; chainBox.replaceChildren(...(st.chain.length ? st.chain.map((f, i) => fxCard(f, i, st.chain.length)) : [empty('CHAÎNE VIDE', 'Ajoute un module : le signal des sources sort tel quel. L’ordre compte — le premier module reçoit le signal en premier.')])); }

  // ====== zone 3 : modulation ======
  const modBox = h('div', { class: 'stack' }); const modAdd = h('select', { 'aria-label': 'Ajouter un modulateur' });
  modAdd.append(h('option', { value: '' }, '+ AJOUTER UN MODULATEUR'), ...Object.values(MODULATORS).map((d) => h('option', { value: d.id }, d.label)));
  modAdd.onchange = () => { if (!modAdd.value) return; const st = host.state; let n = 1; while (st.mods.some((m) => m.id === 'mod' + n)) n++; host.modOp('add', { id: 'mod' + n, type: modAdd.value, params: {} }); ui.open.add('mod' + n); modAdd.value = ''; renderMods(); };
  function targetsOf(st) { return [...st.sources.map((s) => ({ id: s.id, label: (SOURCES[s.type] || EXTERNAL_DEFS[s.type]).label, def: SOURCES[s.type] || EXTERNAL_DEFS[s.type] })), ...st.chain.map((f) => ({ id: f.id, label: EFFECTS[f.type].label, def: EFFECTS[f.type] }))]; }
  function modCard(m, st) {
    const def = MODULATORS[m.type]; const open = ui.open.has(m.id); const body = h('div', { class: 'nz-card__body', hidden: !open }); const bar = modBar(); live.mods.set(m.id, bar);
    const routes = st.routes.filter((r) => r.src === m.id); const tgts = targetsOf(st);
    const label = (r) => { const t = tgts.find((x) => x.id === r.slot); const p = t?.def.params.find((q) => q.id === r.param); return `${t?.label || r.slot} › ${p?.label || r.param}`; };
    const tSel = h('select', { 'aria-label': 'Module cible' }, tgts.map((t) => h('option', { value: t.id }, t.label))); const pSel = h('select', { 'aria-label': 'Paramètre cible' });
    const fillP = () => { const t = tgts.find((x) => x.id === tSel.value); pSel.replaceChildren(...(t ? t.def.params.filter((p) => p.curve === 'lin' || p.curve === 'exp').map((p) => h('option', { value: p.id }, p.label)) : [])); }; tSel.onchange = fillP; fillP();
    const routeRows = routes.map((r) => h('div', { class: 'nz-route' }, h('span', { class: 'mono nz-route__name' }, label(r)), sliderField('Quantité', { min: -1, max: 1, step: 0.01, value: r.amount, fmt: (v) => `${v > 0 ? '+' : ''}${Math.round(v * 100)} %`, onChange: (v) => host.modOp('route', { src: m.id, slot: r.slot, param: r.param, amount: v }) }), iconBtn('✕', 'Retirer cette cible', () => { host.modOp('unroute', { src: m.id, slot: r.slot, param: r.param }); renderMods(); })));
    body.append(h('div', { class: 'nz-grid' }, def.params.map((p) => paramControl(p, m.params[p.id] ?? p.def, (v) => host.modOp('set', { id: m.id, param: p.id, value: v })))),
      h('div', { class: 'label' }, 'CIBLES — une source peut piloter plusieurs réglages'), ...routeRows,
      tgts.length ? h('div', { class: 'nz-row' }, tSel, pSel, h('button', { class: 'btn btn--sm', type: 'button', onclick: () => { if (!pSel.value) return; host.modOp('route', { src: m.id, slot: tSel.value, param: pSel.value, amount: 0.3 }); renderMods(); } }, '+ CIBLE')) : h('p', { class: 'note' }, 'Ajoute d’abord une source ou un module à piloter.'));
    return h('div', { class: 'panel nz-card' }, h('div', { class: 'nz-card__head' }, h('strong', { class: 'nz-card__name' }, def.label), bar, h('span', { class: 'mono muted' }, `${routes.length} cible${routes.length > 1 ? 's' : ''}`), toggle('RÉGLAGES', open, (on) => { on ? ui.open.add(m.id) : ui.open.delete(m.id); body.hidden = !on; }, 'nz-open'), iconBtn('✕', 'Retirer ce modulateur', () => { host.modOp('remove', { id: m.id }); renderMods(); })), body);
  }
  function renderMods() { live.mods.clear(); const st = host.state; modBox.replaceChildren(...(st.mods.length ? st.mods.map((m) => modCard(m, st)) : [empty('AUCUNE MODULATION', 'LFO, aléatoire, séquenceur, chaos… une seule source peut animer plusieurs réglages à la fois.')])); }

  // ====== zone 4 : sortie ======
  const cMeters = h('canvas', { class: 'nz-cv nz-cv--meters', height: 84, 'aria-label': 'Niveaux de sortie' }), cSpec = spectrogramView({ height: 220 }), cScope = h('canvas', { class: 'nz-cv nz-cv--scope', height: 90, 'aria-label': 'Forme d’onde de la sortie' });
  live.meters = cMeters; live.spectrum = cSpec; live.scope = cScope;
  const outBox = h('div', { class: 'stack' }); let masterCtl, ceilCtl;
  function renderOutput() {
    const st = host.state; masterCtl = sliderField('Niveau master', { min: -48, max: 12, step: 0.5, value: st.master.level, unit: 'dB', onChange: (v) => host.call('setMaster', { level: v }) });
    ceilCtl = sliderField('Plafond du limiteur', { min: -24, max: 0, step: 0.5, value: st.master.ceiling, unit: 'dB', onChange: (v) => host.call('setMaster', { ceiling: v }) });
    const cmp = toggle('ORIGINAL / TRAITÉ', false, (on) => { host.call('setBypass', on); cmp.textContent = on ? 'ÉCOUTE : ORIGINAL (sans traitement)' : 'ORIGINAL / TRAITÉ'; }, 'nz-cmp');
    outBox.replaceChildren(h('div', { class: 'nz-grid' }, masterCtl, ceilCtl), cMeters, h('div', { class: 'nz-grid2' }, h('div', null, h('div', { class: 'label' }, 'SPECTROGRAMME (sortie réelle, temps → gauche)'), cSpec), h('div', null, h('div', { class: 'label' }, 'FORME D’ONDE (sortie réelle)'), cScope)), h('div', { class: 'btn-row' }, cmp), exportBox());
  }
  function exportBox() {
    const dur = selectEl([['4', '4 secondes'], ['8', '8 secondes'], ['16', '16 secondes'], ['30', '30 secondes'], ['60', '60 secondes']], '8'); const prog = h('p', { class: 'note', role: 'status' }, ''); const result = h('div', { class: 'stack' });
    const name = () => `Noise ${FACTORY_PRESETS.find((p) => p.id && presetSel.value === 'f:' + p.id)?.name || 'texture'}`;
    const doRender = async (loop) => {
      prog.textContent = 'Rendu en cours…'; try {
        const seconds = Number(dur.value); const r = await host.renderOffline(seconds, { tail: loop ? 3 : 2, sr: 48000, onProgress: (p) => { prog.textContent = `Rendu en cours… ${Math.round(p * 100)} %`; } });
        const out = loop ? makeLoop(r, seconds) : { L: r.L.slice(0, Math.round((seconds + 2) * r.sr)), R: r.R.slice(0, Math.round((seconds + 2) * r.sr)), sr: r.sr };
        let pk = 0; for (let i = 0; i < out.L.length; i++) pk = Math.max(pk, Math.abs(out.L[i]), Math.abs(out.R[i])); if (pk < 1e-4) { prog.textContent = 'Le rendu est silencieux : vérifie que les sources sont actives (ON).'; return; }
        ui.render = { ...out, loop, blob: toWav(out, 24), seconds: out.L.length / out.sr }; prog.textContent = ''; showResult();
      } catch (e) { prog.textContent = `Rendu impossible : ${e.message}`; }
    };
    const showResult = () => {
      const R = ui.render; if (!R) return; const url = URL.createObjectURL(R.blob);
      result.replaceChildren(h('audio', { controls: true, src: url, 'aria-label': 'Écouter le rendu', style: { width: '100%' } }), h('p', { class: 'note mono' }, `${R.loop ? 'BOUCLE' : 'RENDU'} · ${fmtDur(R.seconds)} · WAV 24 bits stéréo`),
        h('div', { class: 'btn-row' }, h('button', { class: 'btn btn--solid btn--sm', type: 'button', onclick: async () => { await saveFile(R.blob, `${name()}${R.loop ? ' loop' : ''}.wav`.replace(/[^\p{L}\p{N} ._-]/gu, '')); } }, 'EXPORTER EN WAV'),
          h('button', { class: 'btn btn--sm', type: 'button', onclick: () => sendToVault(R.blob, name()) }, 'ENVOYER AU VAULT'), h('button', { class: 'btn btn--sm', type: 'button', onclick: () => saveJournal(R.blob) }, 'SAUVER DANS LE JOURNAL'),
          h('button', { class: 'btn btn--sm', type: 'button', onclick: () => useRenderAsSource(R) }, 'REPRENDRE COMME SOURCE')));
    };
    if (ui.render) showResult();
    return h('div', { class: 'stack' }, h('div', { class: 'label' }, 'RENDU ET EXPORT'), h('div', { class: 'nz-row' }, dur, h('button', { class: 'btn btn--solid', type: 'button', onclick: () => doRender(false) }, 'RENDRE'), h('button', { class: 'btn', type: 'button', onclick: () => doRender(true) }, 'RENDRE UNE BOUCLE')), prog, result);
  }
  async function useRenderAsSource(R) { const id = host.call('addSource', 'sample', {}); host.loadSample(id, R); ui.open.add(id); renderSources(); toast('Le rendu est maintenant une source : retraite-le avec d’autres modules.'); }
  async function sendToVault(blob, name, seconds) {
    const riffs = (await db.getAll('riffs')).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)); const sel = h('select', { 'aria-label': 'Riff de destination' }, h('option', { value: '' }, '— nouveau riff —'), riffs.map((r) => h('option', { value: r.id }, r.title || 'RIFF SANS TITRE')));
    const ok = await confirmBox({ title: 'ENVOYER AU VAULT', message: h('div', { class: 'stack' }, h('p', null, 'La texture sera ajoutée aux prises du riff choisi.'), sel), confirmLabel: 'ENVOYER' }); if (!ok) return;
    const rec = await storeTake(blob, { name, duration: seconds ?? ui.render?.seconds, meta: { source: 'noise', state: host.state } });
    let riffId = sel.value; if (!riffId) { const { newRiff } = await import('./vault.js'); const r = await newRiff({ title: name }); riffId = r.id; }
    await db.patch('riffs', riffId, (r) => ({ takes: [...(r.takes || []).filter((t) => t !== rec.id), rec.id] })); toast('Texture envoyée au VAULT.', { action: { label: 'OUVRIR LE RIFF', run: () => go(`/vault/riff/${riffId}`) } });
  }
  async function saveJournal(blob) {
    const title = await promptBox({ title: 'SAUVER DANS LE JOURNAL', label: 'TITRE', value: `Noise — ${new Date().toLocaleDateString('fr-FR')}`, confirmLabel: 'SAUVER' }); if (!title) return;
    const take = blob ? await storeTake(blob, { name: title, duration: ui.render?.seconds, meta: { source: 'noise' } }) : null;
    const e = await db.save('experiments', emptyExperiment({ title, type: 'noise', payload: { state: host.state }, takes: take ? [take.id] : [] })); toast('Son enregistré dans le journal (réglages + prise).', { action: { label: 'OUVRIR', run: () => go(`/lab/x/${e.id}`) } }); fillPrev();
  }

  // ====== panneaux de mode ======
  const layersBox = h('div', { class: 'nz-layers' });
  const mutBox = h('div', { class: 'stack' });
  const prevBox = h('div', { class: 'stack' });
  async function fillPrev() {
    const list = (await db.getAll('experiments')).filter((e) => e.type === 'noise').sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 12);
    prevBox.replaceChildren(...(list.length ? list.map((e) => h('div', { class: 'nz-prev' }, h('span', null, e.title || 'Son sans titre', h('span', { class: 'muted mono' }, ` · ${fmtDate(e.updatedAt)}`)), h('button', { class: 'btn btn--sm', type: 'button', onclick: () => { if (e.payload?.state) { host.load(e.payload.state); renderAll(); toast('Réglages rechargés.'); } } }, 'CHARGER'), h('a', { class: 'btn btn--sm', href: `#/lab/x/${e.id}` }, 'OUVRIR'))) : [h('p', { class: 'note' }, 'Aucun son sauvegardé. Utilise « SAUVER DANS LE JOURNAL » après un rendu.')]));
  }
  function mutatePanel() {
    const srcSel = h('select', { 'aria-label': 'Son à muter' }); const info = h('p', { class: 'note', role: 'status' }, ''); const results = h('div', { class: 'stack' });
    (async () => { const takes = await audioTakes(); srcSel.replaceChildren(h('option', { value: 'current' }, 'RENDU DU RÉGLAGE ACTUEL (4 s)'), ui.render ? h('option', { value: 'render' }, 'DERNIER RENDU') : '', ...takes.map((t) => h('option', { value: 'blob:' + t.id }, `${t.name || 'Prise'} · ${fmtDate(t.createdAt)}`)), ...ui.lineage.filter((n) => n.blobId).map((n) => h('option', { value: 'blob:' + n.blobId }, `MUTATION · ${n.name}`))); srcSel.value = ui.mutSrc in { current: 1 } || [...srcSel.options].some((o) => o.value === ui.mutSrc) ? ui.mutSrc : 'current'; })();
    srcSel.onchange = () => { ui.mutSrc = srcSel.value; };
    const importBtn = h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { const f = await pickFile('audio/*,.wav,.mp3,.m4a,.aac,.ogg,.flac'); if (!f) return; try { const d = await decodeFile(f, host); const rec = await storeTake(f, { name: d.name, duration: d.L.length / d.sr, meta: { source: 'import' } }); ui.mutBuf = { ...d }; ui.mutSrc = 'blob:' + rec.id; const o = h('option', { value: ui.mutSrc }, d.name); srcSel.append(o); srcSel.value = ui.mutSrc; toast(`« ${d.name} » importé et prêt à muter.`); } catch (e) { toast(`Fichier illisible : ${e.message}`, { error: true }); } } }, 'IMPORTER UN SON');
    async function getSource() {
      const v = srcSel.value; if (v === 'current') { const r = await host.renderOffline(4, { tail: 0, sr: 48000 }); return { ...r, name: 'Réglage actuel' }; }
      if (v === 'render') return { ...ui.render, name: 'Rendu' }; if (ui.mutBuf && ui.mutSrc === v) return ui.mutBuf; return decodeBlob(v.slice(5), host);
    }
    const run = async (family, level, btn) => {
      btn.disabled = true; info.textContent = `Mutation ${family} / ${level}…`; await new Promise((r) => setTimeout(r, 30));
      try {
        const src = await getSource(); const parentNode = ui.lineage.find((n) => 'blob:' + n.blobId === srcSel.value);
        const seed = Math.floor(Math.random() * 90000) + 1000; const m = mutate({ L: src.L, R: src.R, sr: src.sr }, { family, level, seed, parent: parentNode?.id || null });
        const blob = toWav(m, 24); const rec = await storeTake(blob, { name: `${m.node.name} (${src.name || 'son'})`, duration: m.L.length / m.sr, meta: { source: 'noise-mutation', node: m.node } });
        ui.lineage.push({ ...m.node, blobId: rec.id, srcName: src.name }); await db.setMeta('noise-lineage', ui.lineage); info.textContent = 'Mutation prête — écoute-la ci-dessous.'; drawLineage(results);
      } catch (e) { info.textContent = `Mutation impossible : ${e.message}`; } finally { btn.disabled = false; }
    };
    const grid = h('div', { class: 'nz-matrix', role: 'grid' }, h('span'), ...Object.keys(MUTATION_LEVELS).map((l) => h('b', { class: 'label' }, l)), ...Object.entries(MUTATION_FAMILIES).flatMap(([fam, f]) => [h('b', { class: 'label' }, f.label), ...Object.keys(MUTATION_LEVELS).map((lv) => { const b = h('button', { class: 'btn btn--sm', type: 'button', 'aria-label': `${f.label} ${lv}`, onclick: () => run(fam, lv, b) }, lv[0] + lv.slice(1).toLowerCase()); return b; })]));
    drawLineage(results);
    return modePanel('MUTATE', 'Choisis un son (riff, prise ou réglage en cours), puis une famille × une intensité. Chaque mutation devient un nouveau son, gardé dans le VAULT, qui peut être muté à nouveau ou réutilisé comme source.', h('div', { class: 'stack' }, h('div', { class: 'nz-row' }, srcSel, importBtn), grid, info, results));
  }
  function drawLineage(box) {
    const nodes = ui.lineage; const depth = (n) => lineagePath(nodes, n.id).length - 1; const ordered = []; const walk = (parent) => nodes.filter((n) => (n.parent || null) === parent).forEach((n) => { ordered.push(n); walk(n.id); }); walk(null);
    box.replaceChildren(...(ordered.length ? [h('div', { class: 'label' }, 'ARBRE DES MUTATIONS'), ...ordered.slice().reverse().slice(0, 40).map((n) => lineageRow(n, depth(n), box))] : [h('p', { class: 'note' }, 'Aucune mutation pour l’instant.')]));
  }
  function lineageRow(n, d, box) {
    const audio = h('audio', { controls: true, preload: 'none', 'aria-label': `Écouter ${n.name}`, style: { width: '100%' } }); (async () => { const rec = n.blobId && await db.getBlobRec(n.blobId); if (rec?.blob) audio.src = URL.createObjectURL(rec.blob); })();
    return h('div', { class: 'panel nz-lin', style: { marginLeft: Math.min(d, 5) * 18 + 'px' } }, h('div', { class: 'nz-lin__head' }, h('strong', null, (d ? '↳ ' : '') + n.name), h('span', { class: 'muted mono' }, ` · ${n.plan.map((p) => EFFECTS[p.type]?.label || p.type).join(' + ')}`)), audio,
      h('div', { class: 'btn-row' }, h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { try { const dd = await decodeBlob(n.blobId, host); const id = host.call('addSource', 'sample', {}); host.loadSample(id, dd); ui.open.add(id); renderSources(); toast('Mutation ajoutée comme source.'); } catch (e) { toast(e.message, { error: true }); } } }, 'COMME SOURCE'),
        h('button', { class: 'btn btn--sm', type: 'button', onclick: () => { ui.mutSrc = 'blob:' + n.blobId; mutBox.replaceChildren(mutatePanel()); toast('Cette mutation est le son à muter : choisis une famille.'); } }, 'MUTER ENCORE'),
        h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { const rec = await db.getBlobRec(n.blobId); if (rec?.blob) sendToVault(rec.blob, n.name); } }, 'AU VAULT'),
        h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { ui.lineage = ui.lineage.filter((x) => x.id !== n.id).map((x) => (x.parent === n.id ? { ...x, parent: n.parent } : x)); await db.setMeta('noise-lineage', ui.lineage); drawLineage(box); } }, 'RETIRER')));
  }
  const modePanel = (title, hint, body) => h('div', { class: 'nz-modepanel' }, h('div', { class: 'nz-modepanel__head' }, h('strong', { class: 'mono' }, title), h('span', { class: 'muted' }, hint)), body);
  // ====== couches : chacune s'allume et s'éteint seule ======
  // Les éléments d'une couche portent son nom dans leur identifiant (drone-…, destroy-…) : rien d'autre à mémoriser.
  const tagOf = (id) => (id.startsWith('drone-') ? 'drone' : id.startsWith('destroy-') ? 'destroy' : 'base');
  const newId = (tag) => `${tag}-${Math.random().toString(36).slice(2, 8)}`;
  const itemsOf = (tag) => { const st = host.state; return { src: st.sources.filter((x) => tagOf(x.id) === tag), fx: st.chain.filter((x) => tagOf(x.id) === tag) }; };
  const LAYERS = [
    { id: 'base', title: 'SON DE BASE', hint: 'Les sources du preset ou du tirage.', add: [] },
    { id: 'drone', title: 'DRONE', hint: 'Une nappe grave qui tient, par-dessus le reste.', add: DRONE_SRC.map((t) => ['src', t, SOURCES[t].label]), first: () => host.call('addSource', 'industrial', { id: newId('drone') }) },
    { id: 'destroy', title: 'DESTRUCTION', hint: 'Des modules qui saturent et cassent TOUT le son.', add: DESTROYERS.map((t) => ['fx', t, EFFECTS[t].label]), first: () => host.call('addFx', 'fuzzarch', { id: newId('destroy') }) },
  ];
  const layerOn = (L) => { const { src, fx } = itemsOf(L.id); const items = L.id === 'base' ? src : [...src, ...fx]; return items.some((x) => x.on); };
  function setLayer(L, on) {
    const { src, fx } = itemsOf(L.id);
    if (on && L.first && !src.length && !fx.length) L.first();          // couche vide : un premier élément sûr
    else { for (const x of src) host.call('setSource', x.id, { on }); if (L.id !== 'base') for (const x of fx) host.call('setFx', x.id, { on }); }
    renderAll();
  }
  function drawLayers() {
    layersBox.replaceChildren(...LAYERS.map((L) => {
      const { src, fx } = itemsOf(L.id), on = layerOn(L);
      const sw = h('button', { class: `nz-switch${on ? ' is-on' : ''}`, type: 'button', 'aria-pressed': String(on), 'aria-label': `${L.title} : ${on ? 'allumé, toucher pour éteindre' : 'éteint, toucher pour allumer'}`, onclick: () => setLayer(L, !on) }, h('span', { class: 'nz-switch__dot', 'aria-hidden': 'true' }), on ? 'ON' : 'OFF');
      const names = [...src.map((x) => [x, SOURCES[x.type]?.label || x.type, 'removeSource']), ...(L.id === 'base' ? [] : fx.map((x) => [x, EFFECTS[x.type]?.label || x.type, 'removeFx']))];
      return h('article', { class: `nz-layer${on ? ' is-on' : ''}`, 'data-layer': L.id },
        h('header', { class: 'nz-layer__head' }, sw, h('div', null, h('h3', { class: 'nz-layer__t' }, L.title), h('p', { class: 'nz-layer__d' }, L.hint))),
        h('div', { class: 'nz-layer__items' }, names.length ? names.map(([x, label, rm]) => h('span', { class: `nz-tag${x.on ? '' : ' is-off'}` }, label, L.id === 'base' ? '' : h('button', { type: 'button', class: 'nz-tag__x', 'aria-label': `Retirer ${label}`, onclick: () => { host.call(rm, x.id); renderAll(); } }, '✕'))) : h('span', { class: 'muted' }, L.id === 'base' ? 'Aucune source.' : 'Vide : ON ajoute un premier son.')),
        L.add.length ? h('details', { class: 'nz-layer__add' }, h('summary', null, '+ AJOUTER'), h('div', { class: 'btn-row' }, L.add.map(([k, t, label]) => h('button', { class: 'btn btn--sm', type: 'button', onclick: () => { host.call(k === 'src' ? 'addSource' : 'addFx', t, { id: newId(L.id) }); renderAll(); } }, label)))) : '');
    }));
  }

  // ====== assemblage ======
  function renderAll() { renderMacros(); renderSources(); renderChain(); renderMods(); renderOutput(); drawLayers(); }
  fillSrcAdd(); fillFxAdd(); await fillPresets(''); fillPrev();
  renderAll();
  // ====== OUTILS (niveau 3) : Pedalboard, Instrument, Autopsie, Collision — construits à l'ouverture ======
  const disposers = []; const toolsHost = h('div', { class: 'stack' }); let toolsBuilt = false, preselect = null;
  const toolsCtx = {
    host, locks: ui.locks, get preselect() { return preselect; }, alive: () => alive, renderAll: () => renderAll(), setPlayUi: () => setPlayUi(), play: () => play(), refreshPresets: () => fillPresets(presetSel.value),
    audioTakes, decodeFile: (f) => decodeFile(f, host), getRender: () => ui.render, sendToVault: (b, n, sec) => sendToVault(b, n, sec), useRenderAsSource: (R) => useRenderAsSource(R),
    onDispose: (fn) => disposers.push(fn), disposeTool: () => { while (disposers.length) { try { disposers.pop()(); } catch { /* ignoré */ } } },
  };
  const buildTools = () => { if (toolsBuilt) return; toolsBuilt = true; toolsHost.replaceChildren(noiseToolsPanel(toolsCtx)); };
  const toolsDrawer = h('details', { class: 'drawer', id: 'nz-tools' }, h('summary', null, 'OUTILS — PEDALBOARD · INSTRUMENT · AUTOPSIE · COLLISION'), toolsHost);
  toolsDrawer.addEventListener('toggle', () => { if (toolsDrawer.open) buildTools(); });
  const Z = (num, title, hint, ...kids) => h('section', { class: 'nz-zone' }, h('header', { class: 'nz-zone__head' }, num ? h('span', { class: 'display num-outline nz-zone__num', 'aria-hidden': 'true' }, num) : '', h('div', null, h('h2', { class: 'display h2' }, title), h('p', { class: 'kicker' }, hint))), ...kids);
  // Étapes numérotées : l'ordre dans lequel on s'en sert.
  const step = (n, title, hint, ...kids) => h('section', { class: 'nz-step' }, h('header', { class: 'nz-step__head' }, h('span', { class: 'nz-step__n display', 'aria-hidden': 'true' }, String(n)), h('div', null, h('h2', { class: 'nz-step__t' }, title), hint ? h('p', { class: 'nz-step__d' }, hint) : '')), ...kids);
  const start = step(1, 'POINT DE DÉPART', 'Un preset, ou un tirage au hasard (du plus doux au plus extrême).', h('div', { class: 'nz-l2__row' }, h('span', { class: 'kicker' }, 'PRESET'), presetBox), h('div', { class: 'nz-l2__row' }, h('span', { class: 'kicker' }, 'TIRAGE'), randRow), lockBox);
  const layers = step(2, 'COUCHES', 'Chaque couche s’allume et s’éteint seule, pendant que ça joue.', layersBox);
  const knobs = step(3, 'BOUTONS', 'Un geste, plusieurs réglages à la fois. Tout à zéro = le son tel quel.', macrosBox);
  const zSrc = Z('', 'SOURCES', 'Ce qui produit le son — empile-en autant que tu veux', srcBox, h('div', { class: 'nz-row' }, srcAdd));
  const zMod = Z('', 'MODULATION', 'Ce qui fait bouger les réglages', modBox, h('div', { class: 'nz-row' }, modAdd));
  const zOut = step(4, 'ÉCOUTER ET GARDER', 'Niveau, ce qui sort, rendu en fichier.', outBox);
  const hood = (...kids) => h('details', { class: 'drawer nz-hood', id: 'nz-detail' }, h('summary', null, 'SOUS LE CAPOT — chaque source, chaque module, chaque réglage'), h('div', { class: 'stack', style: { gap: '28px' } }, ...kids));
  const prev = h('details', { class: 'drawer' }, h('summary', null, 'SONS PRÉCÉDENTS'), prevBox);
  const mutDrawer = h('details', { class: 'drawer', id: 'nz-mutate' }, h('summary', null, 'MUTER UN SON — transformer une prise ou un rendu'), mutBox);
  mutDrawer.addEventListener('toggle', () => { if (mutDrawer.open && !mutBox.firstChild) mutBox.replaceChildren(mutatePanel()); });
  if (focus === 'pedals') {
    // CRÉATEUR DE PÉDALES : tirer un pédalier, l'entendre, retoucher chaque pédale. Le reste du moteur reste sous le capot.
    const pedals = noiseToolsPanel({ ...toolsCtx, only: 'pedalboard' });
    root.append(transport,
      step(1, 'TIRER UN PÉDALIER', 'Choisis un style, génère, puis ▶ JOUER : le son passe dans tes pédales, vérifié ni muet ni emballé.', pedals),
      step(2, 'TON PÉDALIER', 'Dans l’ordre du signal : allume, éteins, retouche chaque pédale.', h('div', { class: 'stack' }, chainBox, h('div', { class: 'nz-row' }, fxAdd))),
      knobs, hood(start, zSrc, zMod), zOut, prev);
  } else {
    root.append(transport, start, layers, knobs,
      hood(zSrc, Z('', 'MODULES', 'Le signal traverse les modules dans l’ordre, du haut vers le bas', chainBox, h('div', { class: 'nz-row' }, fxAdd)), zMod),
      zOut, mutDrawer, toolsDrawer, prev);
  }

  // ====== boucle d'affichage : données réelles uniquement ======
  const onViz = (e) => {
    if (e.type !== 'viz') return; const v = e.viz;
    for (const [id, fn] of live.fx) if (!id.includes(':')) { const item = v.chain.find((c) => c.id === id); fn(item?.viz); }
    for (const [id, bar] of live.mods) bar.set(v.mods[id] || 0);
  };
  host.on(onViz);
  function loop() { cancelAnimationFrame(raf); const tick = () => { if (!alive) return; drawMeters(cMeters, host.viz?.meters, host.state.master.ceiling); cSpec.step(host.analyser, host.ctx?.sampleRate || 48000); drawScope(cScope, host.analyser); raf = requestAnimationFrame(tick); }; tick(); }
  const zq = currentQuery().get('zone');
  if (zq) { // zone (ou prise entière) envoyée par Forensics : devient une source, et l'Autopsie la présélectionne
    const [blobId, zoneId] = zq.split(':');
    try { const zone = zoneId && zoneId !== 'all' ? (await getZones(blobId)).find((z) => z.id === zoneId) : null; if (zoneId && zoneId !== 'all' && !zone) throw new Error('zone introuvable'); const d = await decodeZone(blobId, zone, { targetSr: host.model.sr });
      const id = host.call('addSource', 'sample', {}); host.loadSample(id, d); ui.open.add(id); renderSources(); preselect = { blobId, zoneId: zoneId || 'all' }; toolsDrawer.open = true; buildTools(); toast(`« ${d.name} » ajouté comme source (${fmtDur(d.L.length / d.sr)}).`); }
    catch (e) { toast(`Zone indisponible : ${e.message}`, { error: true }); }
  }
  setPlayUi(); drawMeters(cMeters, null, host.state.master.ceiling); cSpec.step(null, 48000); drawScope(cScope, null);
  const cleanup = () => { alive = false; toolsCtx.disposeTool(); cancelAnimationFrame(raf); document.removeEventListener('keydown', onKey); clearTimeout(saveTimer); db.setMeta('noise-last', host.state).catch(() => {}); host.panic(); host.destroy(); };
  root.__host = host; // accès pour les tests de bout en bout
  return { node: root, cleanup };
}
