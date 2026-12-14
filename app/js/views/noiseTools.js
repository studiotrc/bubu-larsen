// NOISE GENERATOR › OUTILS : Random Pedalboard, Feedback Instrument, Audio Autopsy, Sonic Collision.
// Chaque outil agit sur le vrai moteur (host / Engine) ; aucune valeur affichée n'est inventée. Exports : saveFile (platform.js) uniquement.
import { h, fmtDate, fmtDur } from '../lib/dom.js';
import * as db from '../lib/db.js';
import { toast, promptBox, selectEl } from '../ui/common.js';
import { sliderField } from '../ui/noiseParts.js';
import { saveFile, pickFile } from '../lib/platform.js';
import { toWav } from '../noise/host.js';
import { Engine } from '../noise/engine.js';
import { EFFECTS, SOURCES } from '../noise/registry.js';
import { FACTORY_PRESETS } from '../noise/presets.js';
import { checkState } from '../noise/randomize.js';
import { randomPedalboard, PEDAL_STYLES } from '../noise/pedalboard.js';
import { scaleNotes, INSTRUMENT_SCALES, ensureInstrument, playNote, stopNote, killNote, midiName } from '../noise/instrument.js';
import { autopsyPlan, applyPlan } from '../noise/autopsy.js';
import { collide, renderSide, COLLISION_MODES } from '../noise/collision.js';
import { resampleBuf } from '../noise/resample.js';
import { forensicAnalysis } from '../audio/forensics.js';
import { getZones, decodeZone } from '../audio/zones.js';

const chip = (label, pressed, onClick) => h('button', { type: 'button', class: 'btn btn--sm nz-chip', 'aria-pressed': String(!!pressed), onclick: onClick }, label);
const mono = (d) => { const o = new Float32Array(d.L.length); for (let i = 0; i < o.length; i++) o[i] = (d.L[i] + (d.R ? d.R[i] : d.L[i])) / 2; return o; };
const safeName = (s) => String(s).replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'Noise';
const tick = () => new Promise((r) => setTimeout(r, 20));

/** ctx : { host, renderAll, audioTakes, decodeFile, sendToVault(blob,name), useRenderAsSource(R), locks:Set, preselect } */
export function noiseToolsPanel(ctx) {
  const { host } = ctx; let tab = ctx.preselect ? 'autopsy' : 'pedalboard'; const body = h('div', { class: 'stack nz-tools__body' });
  const sr = () => host.model.sr;

  // ---------- sélecteur de matière sonore partagé (prise / zone / import / dernier rendu) ----------
  async function sourcePicker({ label, withGenerated = false, preselect = null }) {
    const sel = h('select', { 'aria-label': label }), zoneSel = h('select', { 'aria-label': `Zone de ${label}`, hidden: true });
    const takes = await ctx.audioTakes(); let imported = null;
    const gen = withGenerated ? ['pink', 'brown', 'industrial', 'metal', 'rumble', 'chaos'].filter((t) => SOURCES[t]).map((t) => h('option', { value: 'gen:' + t }, `GÉNÉRÉ · ${SOURCES[t].label}`)) : [];
    sel.append(...[ctx.getRender() ? h('option', { value: 'render' }, 'DERNIER RENDU') : '', ...takes.map((t) => h('option', { value: 'blob:' + t.id }, `${t.name || 'Prise'} · ${fmtDate(t.createdAt)}`)), ...gen].filter(Boolean));
    const fillZones = async () => {
      const v = sel.value; zoneSel.hidden = true; zoneSel.replaceChildren(); if (!v.startsWith('blob:')) return;
      const zs = await getZones(v.slice(5)); if (!zs.length) return;
      zoneSel.append(h('option', { value: '' }, 'TOUTE LA PRISE'), ...zs.map((z) => h('option', { value: z.id }, `ZONE · ${z.label}`))); zoneSel.hidden = false;
      if (preselect?.zoneId && v === 'blob:' + preselect.blobId) zoneSel.value = preselect.zoneId === 'all' ? '' : preselect.zoneId;
    };
    sel.onchange = fillZones;
    if (preselect?.blobId) { if (![...sel.options].some((o) => o.value === 'blob:' + preselect.blobId)) sel.append(h('option', { value: 'blob:' + preselect.blobId }, 'PRISE ENVOYÉE PAR FORENSICS')); sel.value = 'blob:' + preselect.blobId; }
    await fillZones();
    const imp = h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { const f = await pickFile('audio/*,.wav,.mp3,.m4a,.aac,.ogg,.flac'); if (!f) return; try { imported = await ctx.decodeFile(f); const o = h('option', { value: 'file' }, `FICHIER · ${imported.name}`); sel.append(o); sel.value = 'file'; zoneSel.hidden = true; } catch (e) { toast(`Fichier illisible : ${e.message}`, { error: true }); } } }, 'IMPORTER');
    /** → { kind:'sample', L, R, sr, name } | { kind:'gen', type, name } ; échantillons ramenés à la fréquence du moteur. */
    const get = async () => {
      const v = sel.value; if (!v) throw new Error('Aucune source : enregistre une prise, importe un fichier ou fais un rendu.');
      if (v.startsWith('gen:')) return { kind: 'gen', type: v.slice(4), name: SOURCES[v.slice(4)].label };
      if (v === 'render') { const R = ctx.getRender(); return { kind: 'sample', ...resampleBuf({ L: R.L, R: R.R, sr: R.sr }, sr()), sr: sr(), name: 'Dernier rendu' }; }
      if (v === 'file') return { kind: 'sample', ...resampleBuf(imported, sr()), sr: sr(), name: imported.name };
      const blobId = v.slice(5), zone = zoneSel.value ? (await getZones(blobId)).find((z) => z.id === zoneSel.value) : null;
      const d = await decodeZone(blobId, zone, { ctx: host.ctx || null, targetSr: sr() }); return { kind: 'sample', ...d, sr: sr() };
    };
    return { node: h('div', { class: 'nz-row' }, sel, zoneSel, imp), get };
  }

  function resultBox() {
    const box = h('div', { class: 'stack' });
    box.show = (R, name, info) => {
      const blob = toWav(R, 24), url = URL.createObjectURL(blob);
      box.replaceChildren(h('audio', { controls: true, src: url, 'aria-label': 'Écouter le résultat', style: { width: '100%' } }), h('p', { class: 'note mono' }, `${info || 'RÉSULTAT'} · ${fmtDur(R.L.length / R.sr)} · WAV 24 bits stéréo`),
        h('div', { class: 'btn-row' }, h('button', { class: 'btn btn--solid btn--sm', type: 'button', onclick: () => saveFile(blob, `${safeName(name)}.wav`) }, 'EXPORTER EN WAV'),
          h('button', { class: 'btn btn--sm', type: 'button', onclick: () => ctx.sendToVault(blob, name, R.L.length / R.sr) }, 'ENVOYER AU VAULT'),
          h('button', { class: 'btn btn--sm', type: 'button', onclick: () => ctx.useRenderAsSource(R) }, 'REPRENDRE COMME SOURCE')));
    };
    return box;
  }

  // =================== RANDOM PEDALBOARD ===================
  function pedalboardPane() {
    const o = { style: 'destroy', size: 4, intensity: 0.6 }; let undo = null;
    const list = h('div', { class: 'stack nz-pb__list' }), info = h('p', { class: 'note', role: 'status' }, '');
    const seedIn = h('input', { type: 'text', inputmode: 'numeric', placeholder: 'graine (auto)', 'aria-label': 'Graine du pédalier', class: 'nz-seed' });
    const draw = () => {
      const st = host.state; list.replaceChildren(...(st.chain.length ? st.chain.map((f, i) => h('div', { class: 'nz-pb__row' }, h('span', { class: 'mono muted' }, String(i + 1).padStart(2, '0')), h('strong', null, EFFECTS[f.type].label), h('span', { class: 'muted mono' }, EFFECTS[f.type].family),
        chip(ctx.locks.has(f.id) ? 'VERROUILLÉ' : 'VERROU', ctx.locks.has(f.id), (e) => { const b = e.currentTarget; const on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(on)); b.textContent = on ? 'VERROUILLÉ' : 'VERROU'; on ? ctx.locks.add(f.id) : ctx.locks.delete(f.id); }),
        h('button', { class: 'btn btn--sm', type: 'button', 'aria-label': `Retirer ${EFFECTS[f.type].label}`, onclick: () => { undo = host.state; host.call('removeFx', f.id); ctx.renderAll(); draw(); } }, '✕'))) : [h('p', { class: 'note' }, 'Chaîne vide : génère un pédalier.')]));
    };
    const gen = async () => {
      const seed = Number(seedIn.value) || Math.floor(Math.random() * 900000) + 100000; info.textContent = 'Tirage et vérification hors ligne…'; await tick();
      const r = randomPedalboard(host.state, { style: o.style, size: o.size, intensity: o.intensity, seed, locks: ctx.locks, sr: sr(), samples: host.samples });
      if (r.failed) { info.textContent = 'Aucun pédalier exploitable avec ces sources (silence) : ajoute une source active, puis réessaie.'; return; }
      undo = host.state; host.load(r.state); ctx.renderAll(); draw(); seedIn.value = ''; seedIn.placeholder = `dernière : ${seed}`;
      info.textContent = `Pédalier ${PEDAL_STYLES[o.style].label} · ${r.state.chain.length} pédale(s) · graine ${seed}${r.attempts > 1 ? ` · ${r.attempts} essais` : ''} · vérifié : ni silencieux ni emballé.`;
    };
    const listen = async () => { try { if (ctx.play) await ctx.play(); else await host.start(); ctx.setPlayUi(); } catch (e) { toast(`Audio indisponible : ${e.message}`, { error: true }); } };
    const save = async () => {
      const st = host.state; if (!st.chain.length) { toast('Rien à sauver : la chaîne est vide.'); return; }
      const name = await promptBox({ title: 'SAUVER CE PÉDALIER', label: 'NOM', value: '', confirmLabel: 'SAUVER' }); if (!name) return;
      await db.save('presets', { kind: 'noise', name, category: 'PÉDALIER', state: st }); toast('Pédalier sauvegardé : il est dans la liste des presets (MES RÉGLAGES).'); ctx.refreshPresets();
    };
    draw();
    return h('div', { class: 'stack' },
      h('div', { class: 'nz-row' }, selectEl(Object.entries(PEDAL_STYLES).map(([k, v]) => [k, v.label]), o.style, { 'aria-label': 'Style du pédalier', onchange: (e) => { o.style = e.target.value; } }), seedIn),
      h('div', { class: 'nz-grid' }, sliderField('Nombre de pédales', { min: 1, max: 8, step: 1, value: o.size, fmt: (v) => String(v), onChange: (v) => { o.size = v; } }), sliderField('Agressivité', { min: 0.05, max: 1, step: 0.01, value: o.intensity, fmt: (v) => `${Math.round(v * 100)} %`, onChange: (v) => { o.intensity = v; } })),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn btn--solid btn--sm', type: 'button', onclick: gen }, 'GÉNÉRER LE PÉDALIER'), h('button', { class: 'btn btn--sm', type: 'button', onclick: listen }, 'ÉCOUTER'),
        h('button', { class: 'btn btn--sm', type: 'button', onclick: () => { if (!undo) { toast('Rien à annuler.'); return; } const cur = host.state; host.load(undo); undo = cur; ctx.renderAll(); draw(); } }, 'ANNULER / RÉTABLIR'), h('button', { class: 'btn btn--sm', type: 'button', onclick: save }, 'SAUVER LE PÉDALIER')),
      info, h('div', { class: 'label' }, 'CHAÎNE (ordre du signal) — verrouille ce qui te plaît, retire le reste, puis régénère'), list,
      h('p', { class: 'note' }, 'Les réglages fins de chaque pédale sont juste en dessous, dans TON PÉDALIER.'));
  }

  // =================== FEEDBACK INSTRUMENT ===================
  function instrumentPane() {
    const o = { root: 40, scale: 'minor' }; let fxId = null, last = null; const api = { state: () => host.state, call: (m, ...a) => host.call(m, ...a), nodeCall: (id, m, ...a) => host.nodeCall(id, m, ...a) };
    const pads = h('div', { class: 'nz-pads', role: 'group', 'aria-label': 'Pads de résonance' }), status = h('p', { class: 'note mono', role: 'status' }, 'Appuie sur un pad : la résonance démarre, le son dure tant que le gain de boucle la soutient.');
    const ensure = async () => { try { if (ctx.play) await ctx.play(); else await host.start(); ctx.setPlayUi(); } catch (e) { toast(`Audio indisponible : ${e.message}`, { error: true }); return false; } if (host.panicked) { toast('Arrêt d’urgence actif : appuie sur RELANCER d’abord.'); return false; } const before = host.state.chain.length; fxId = ensureInstrument(api); if (host.state.chain.length !== before) { ctx.renderAll(); drawCtl(); } return true; };
    // Les sources du Noise excitent aussi la boucle : pour jouer l'instrument seul, elles sont coupées le temps du jeu, puis remises telles quelles.
    let muteSrc = true; const muted = [];
    const applyMute = () => { if (!muteSrc) return; let n = 0; for (const s of host.state.sources) if (s.on) { host.call('setSource', s.id, { on: false }); muted.push(s.id); n++; } if (n) ctx.renderAll(); };
    const restoreSrc = () => { if (!muted.length) return; for (const id of muted.splice(0)) host.call('setSource', id, { on: true }); if (ctx.alive()) ctx.renderAll(); };
    ctx.onDispose(restoreSrc);
    const hit = async (n, vel = 0.9) => { if (!(await ensure())) return; applyMute(); playNote(api, fxId, n.hz, vel); last = n; status.textContent = `${n.name} · ${n.hz.toFixed(1)} Hz`; };
    const notes = () => scaleNotes(o.root, o.scale, 14);
    const drawPads = () => pads.replaceChildren(...notes().map((n, i) => { const b = h('button', { type: 'button', class: 'btn nz-pad', 'aria-label': `Note ${n.name}`, onpointerdown: (e) => { e.preventDefault(); hit(n, 0.6 + 0.4 * Math.min(1, (e.offsetY || 20) / 60)); } }, h('b', null, n.name), h('span', { class: 'mono muted' }, `${Math.round(n.hz)} Hz`), h('i', { class: 'mono muted' }, i < 10 ? String((i + 1) % 10) : '')); b.onkeydown = (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); hit(n); } }; return b; }));
    const ctl = h('div', { class: 'nz-grid' });
    function drawCtl() {
      const fx = host.state.chain.find((f) => f.type === 'feedbacklab'); if (!fx) { ctl.replaceChildren(h('p', { class: 'note' }, 'Le Feedback Lab dédié est créé à la première note.')); return; }
      const def = EFFECTS.feedbacklab; const P = (id, label, min, max, step, fmt) => sliderField(label, { min, max, step, value: fx.params[id], fmt, onChange: (v) => host.call('setParam', fx.id, id, v) });
      const mode = h('label', { class: 'field' }, h('span', { class: 'label' }, 'Mode'), selectEl(def.params.find((p) => p.id === 'mode').choices.map((c, i) => [String(i), c]), String(fx.params.mode), { 'aria-label': 'Mode de résonance', onchange: (e) => host.call('setParam', fx.id, 'mode', Number(e.target.value)) }));
      ctl.replaceChildren(mode, P('gain', 'Gain de boucle (durée)', 0, 1, 0.01, (v) => `${Math.round(v * 100)} %`), P('character', 'Caractère', 0, 1, 0.01, (v) => `${Math.round(v * 100)} %`), P('tone', 'Ton (aigus)', 400, 12000, 10, (v) => `${Math.round(v)} Hz`), P('instab', 'Instabilité', 0, 1, 0.01, (v) => `${Math.round(v * 100)} %`), P('ceiling', 'Plafond de boucle', -30, 0, 0.5, (v) => `${v} dB`));
    }
    const kb = (e) => { if (!ctx.alive() || e.repeat || e.metaKey || e.ctrlKey || e.altKey || /input|select|textarea/i.test(e.target.tagName)) return; const i = '1234567890'.indexOf(e.key); if (i >= 0 && notes()[i]) { hit(notes()[i]); } };
    document.addEventListener('keydown', kb); ctx.onDispose(() => document.removeEventListener('keydown', kb));
    const rootSel = selectEl(Array.from({ length: 24 }, (_, i) => [String(28 + i), midiName(28 + i)]), String(o.root), { 'aria-label': 'Note de départ', onchange: (e) => { o.root = Number(e.target.value); drawPads(); } });
    const scSel = selectEl(Object.entries(INSTRUMENT_SCALES).map(([k, v]) => [k, v.label]), o.scale, { 'aria-label': 'Gamme', onchange: (e) => { o.scale = e.target.value; drawPads(); } });
    drawPads(); drawCtl();
    return h('div', { class: 'stack' }, h('div', { class: 'nz-row' }, rootSel, scSel, chip('SOURCES COUPÉES PENDANT LE JEU', true, (e) => { const b = e.currentTarget; muteSrc = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(muteSrc)); if (!muteSrc) restoreSrc(); }), h('span', { class: 'note' }, 'Touches 1 à 0 du clavier = les dix premiers pads.')), pads,
      h('div', { class: 'btn-row' }, h('button', { class: 'btn btn--sm', type: 'button', onclick: () => { if (fxId) { stopNote(api, fxId); status.textContent = 'STOP : la boucle retombe en 40 ms.'; } } }, 'STOP (chute douce)'), h('button', { class: 'btn btn--sm', type: 'button', onclick: () => { if (fxId) { killNote(api, fxId); status.textContent = 'KILL : boucle vidée.'; } } }, 'KILL (vide la boucle)'),
        h('button', { class: 'btn btn--sm', type: 'button', onclick: () => last && hit(last, 1) }, 'RÉPÉTER LA NOTE')), status, ctl,
      h('p', { class: 'note' }, 'Protections : plafond de boucle + garde d’emballement du Feedback Lab, limiteur de sortie, ARRÊT D’URGENCE (Échap). Aucune note ne peut dépasser le plafond réglé.'));
  }

  // =================== AUDIO AUTOPSY ===================
  async function autopsyPane() {
    const picker = await sourcePicker({ label: 'Source à autopsier', preselect: ctx.preselect }); const o = { intensity: 0.6 }; let cur = null;
    const out = h('div', { class: 'stack' }), info = h('p', { class: 'note', role: 'status' }, '');
    const run = async () => {
      info.textContent = 'Analyse du son…'; await tick();
      try {
        const src = await picker.get(); if (src.kind !== 'sample') throw new Error('Choisis un son enregistré ou importé : un générateur n’a rien à analyser.');
        const x = mono(src), a = forensicAnalysis(x, src.sr); const plan = autopsyPlan(a, { intensity: o.intensity }); cur = { src, a, plan }; showPlan();
        info.textContent = '';
      } catch (e) { info.textContent = `Autopsie impossible : ${e.message}`; }
    };
    const showPlan = () => {
      const { src, plan } = cur;
      out.replaceChildren(h('div', { class: 'label' }, `DIAGNOSTIC — ${src.name} · ${fmtDur(src.L.length / src.sr)}`), ...plan.notes.map((n) => h('p', { class: 'note' }, n)),
        h('div', { class: 'label' }, 'TRAITEMENT DÉDUIT (chaque module vient d’une mesure)'), ...plan.chain.map((s, i) => h('div', { class: 'nz-pb__row' }, h('span', { class: 'mono muted' }, String(i + 1).padStart(2, '0')), h('strong', null, EFFECTS[s.type].label), h('span', { class: 'note' }, s.note))),
        h('div', { class: 'btn-row' }, h('button', { class: 'btn btn--solid btn--sm', type: 'button', onclick: apply }, 'APPLIQUER AU NOISE GENERATOR'), h('button', { class: 'btn btn--sm', type: 'button', onclick: render }, 'RENDRE LE RÉSULTAT')), res);
    };
    const res = resultBox();
    const build = () => { const e = new Engine(sr(), 7); const { srcId, fxIds } = applyPlan(e, cur.plan, null); const st = e.toJSON(); return { st, srcId, fxIds }; };
    const apply = async () => {
      const { st, srcId, fxIds } = build(); const samples = new Map([[srcId, { L: cur.src.L, R: cur.src.R }]]); const c = checkState(st, sr(), 1.6, samples);
      if (c.ok) st.master = { ...(st.master || {}), level: Math.round(c.level * 10) / 10, ceiling: -1 };
      host.load(st); host.loadSample(srcId, cur.src); cur.plan.chain.forEach((s, i) => { if (s.mask) host.nodeCall(fxIds[i], 'setMask', s.mask); }); ctx.renderAll();
      toast(c.ok ? 'Autopsie appliquée : le son est maintenant la source, traité selon les mesures.' : 'Appliqué, mais le résultat est très faible : ajuste l’intensité.'); try { await host.start(); ctx.setPlayUi(); } catch { /* geste utilisateur requis : JOUER */ }
    };
    const render = async () => {
      info.textContent = 'Rendu…'; await tick();
      try { const e = new Engine(sr(), 7); const { srcId, fxIds } = applyPlan(e, cur.plan, cur.src); cur.plan.chain.forEach((s, i) => { if (s.mask) e.slot(fxIds[i]).node.setMask(s.mask); });
        const o2 = e.render(Math.min(20, cur.src.L.length / cur.src.sr), { tail: 2 }); void srcId; let pk = 0; for (let i = 0; i < o2.L.length; i++) pk = Math.max(pk, Math.abs(o2.L[i]), Math.abs(o2.R[i]));
        if (pk > 0.9) { const k = 0.9 / pk; for (let i = 0; i < o2.L.length; i++) { o2.L[i] *= k; o2.R[i] *= k; } }
        res.show(o2, `Autopsie ${cur.src.name}`, 'AUTOPSIE'); info.textContent = '';
      } catch (er) { info.textContent = `Rendu impossible : ${er.message}`; }
    };
    if (ctx.preselect) queueMicrotask(run);
    return h('div', { class: 'stack' }, h('p', { class: 'note' }, 'Mesure le son (hauteur, résonances, attaques, bruit de fond, dynamique) puis construit le traitement qui part de ces mesures.'), picker.node,
      sliderField('Intensité du traitement', { min: 0.1, max: 1, step: 0.01, value: o.intensity, fmt: (v) => `${Math.round(v * 100)} %`, onChange: (v) => { o.intensity = v; if (cur) { cur.plan = autopsyPlan(cur.a, { intensity: v }); showPlan(); } } }),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn btn--solid btn--sm', type: 'button', onclick: run }, 'ANALYSER')), info, out);
  }

  // =================== SONIC COLLISION ===================
  async function collisionPane() {
    const A = await sourcePicker({ label: 'Source A', withGenerated: true }), B = await sourcePicker({ label: 'Source B', withGenerated: true });
    const procOpts = [['none', 'AUCUN TRAITEMENT'], ['current', 'CHAÎNE ACTUELLE DU NOISE'], ...FACTORY_PRESETS.map((p) => [p.id, p.name])];
    const procA = selectEl(procOpts, 'none', { 'aria-label': 'Traitement de A' }), procB = selectEl(procOpts, 'none', { 'aria-label': 'Traitement de B' });
    const o = { mode: 'ring', amount: 0.8, mix: 1, offset: 3, seconds: 6 }; const info = h('p', { class: 'note', role: 'status' }, ''), res = resultBox(), hint = h('p', { class: 'note' }, COLLISION_MODES.ring.hint);
    const sideState = (src, proc) => {
      let chain = []; if (proc === 'current') chain = host.state.chain.map((f) => ({ ...f })); else if (proc !== 'none') chain = FACTORY_PRESETS.find((p) => p.id === proc).build().chain.map((f) => ({ ...f }));
      const srcs = src.kind === 'gen' ? [{ id: 'src1', type: src.type, on: true, params: {} }] : [{ id: 'src1', type: 'sample', on: true, params: { level: -3 } }];
      return { v: 1, seed: 11, bpm: 120, master: { level: 0, ceiling: 0 }, sources: srcs, chain, mods: [], routes: [], macros: [] };
    };
    const go = async () => {
      info.textContent = 'Collision en cours…'; await tick();
      try {
        const [a, b] = [await A.get(), await B.get()]; const dur = o.seconds;
        const ra = renderSide(sideState(a, procA.value), dur, { sr: sr(), sample: a.kind === 'sample' ? a : null, tail: 0.5 }); await tick();
        const rb = renderSide(sideState(b, procB.value), dur, { sr: sr(), sample: b.kind === 'sample' ? b : null, tail: 0.5 }); await tick();
        const out = collide(ra, rb, { mode: o.mode, amount: o.amount, mix: o.mix, offsetMs: o.offset });
        let pk = 0; for (let i = 0; i < out.L.length; i++) pk = Math.max(pk, Math.abs(out.L[i])); if (pk < 1e-4) { info.textContent = 'La collision est silencieuse (les deux sources s’annulent ou sont muettes) : change de mode ou de quantité.'; return; }
        res.show(out, `Collision ${a.name} x ${b.name}`, `COLLISION ${COLLISION_MODES[o.mode].label}`); info.textContent = '';
      } catch (e) { info.textContent = `Collision impossible : ${e.message}`; }
    };
    return h('div', { class: 'stack' }, h('div', { class: 'label' }, 'SOURCE A'), A.node, h('div', { class: 'nz-row' }, h('span', { class: 'kicker' }, 'TRAITEMENT A'), procA), h('div', { class: 'label' }, 'SOURCE B'), B.node, h('div', { class: 'nz-row' }, h('span', { class: 'kicker' }, 'TRAITEMENT B'), procB),
      h('div', { class: 'nz-row' }, selectEl(Object.entries(COLLISION_MODES).map(([k, v]) => [k, v.label]), o.mode, { 'aria-label': 'Mode de collision', onchange: (e) => { o.mode = e.target.value; hint.textContent = COLLISION_MODES[o.mode].hint; } }), selectEl([['4', '4 s'], ['6', '6 s'], ['10', '10 s'], ['20', '20 s']], '6', { 'aria-label': 'Durée', onchange: (e) => { o.seconds = Number(e.target.value); } })), hint,
      h('div', { class: 'nz-grid' }, sliderField('Force de la collision', { min: 0, max: 1, step: 0.01, value: o.amount, fmt: (v) => `${Math.round(v * 100)} %`, onChange: (v) => { o.amount = v; } }), sliderField('Collision / A+B secs', { min: 0, max: 1, step: 0.01, value: o.mix, fmt: (v) => `${Math.round(v * 100)} %`, onChange: (v) => { o.mix = v; } }), sliderField('Décalage (interférence)', { min: 0.05, max: 40, step: 0.05, value: o.offset, fmt: (v) => `${v.toFixed(2)} ms`, onChange: (v) => { o.offset = v; } })),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn btn--solid btn--sm', type: 'button', onclick: go }, 'FAIRE COLLISIONNER')), info, res);
  }

  const panes = { pedalboard: ['PEDALBOARD', pedalboardPane], instrument: ['INSTRUMENT', instrumentPane], autopsy: ['AUTOPSIE', autopsyPane], collision: ['COLLISION', collisionPane] };
  const bar = h('div', { class: 'nz-row', role: 'group', 'aria-label': 'Outils Noise' });
  async function show() {
    ctx.disposeTool(); bar.replaceChildren(...Object.entries(panes).map(([k, [l]]) => chip(l, k === tab, () => { tab = k; show(); })));
    body.replaceChildren(h('p', { class: 'note' }, 'Chargement…')); const node = await panes[tab][1](); body.replaceChildren(node);
  }
  if (ctx.only) { tab = ctx.only; for (const k of Object.keys(panes)) if (k !== ctx.only) delete panes[k]; }
  const root = h('div', { class: 'stack' }, ctx.only ? '' : bar, body); show(); root.__tab = () => tab; root.__select = (k) => { tab = k; show(); };
  return root;
}
