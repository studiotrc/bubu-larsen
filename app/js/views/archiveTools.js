// TONE ARCHIVE › ASSISTANT SONORE et PEDALBOARD SCANNER.
// Assistant : règles locales sur l'inventaire réel (archive/assistant.js), hors connexion, aucun matériel inventé.
// Scanner : AUCUNE reconnaissance d'image n'est simulée. Identification assistée : tu poses un repère sur chaque pédale de la photo,
// tu la relies à une fiche de l'inventaire (ou tu en crées une), tu ordonnes la chaîne, puis tu la sauves ou la convertis en configuration.
import { h } from '../lib/dom.js';
import * as db from '../lib/db.js';
import { go } from '../router.js';
import { emptyConfig, emptyGear, emptyBoard, catLabel, untitled } from '../lib/models.js';
import { section, empty, field, selectEl, toast, confirmBox, modal } from '../ui/common.js';
import { autosaver } from '../ui/autosave.js';
import { shrinkImage } from '../ui/photos.js';
import { pickFile, saveFile } from '../lib/platform.js';
import { TUNINGS } from '../audio/theory.js';
import { recommend, toConfigChain, describeProposal, classify, ORDER, UNIVERSES, GOALS } from '../archive/assistant.js';

const gearName = (g) => (g ? `${g.brand ? g.brand + ' ' : ''}${g.name || 'SANS NOM'}`.trim() : 'MATÉRIEL SUPPRIMÉ');
const midValues = (g) => { const v = {}; for (const c of g?.controls || []) v[c.id] = (c.max - c.min) / 2 + c.min; return v; };

// =================== ASSISTANT SONORE ===================
export async function assistantTool() {
  const gear = await db.getAll('gear'); const byId = new Map(gear.map((g) => [g.id, g]));
  const S = { universe: 'doom', goal: 'none', tuning: 'standard', useLoop: false };
  const out = h('div', { class: 'stack', 'aria-live': 'polite' });
  const I = {
    universe: selectEl(Object.entries(UNIVERSES).map(([k, v]) => [k, v.label]), S.universe, { 'aria-label': 'Univers' }),
    goal: selectEl(Object.entries(GOALS), S.goal, { 'aria-label': 'Objectif' }),
    tuning: selectEl(TUNINGS.map((t) => [t.id, t.label]), S.tuning, { 'aria-label': 'Accordage' }),
    loop: h('input', { type: 'checkbox', id: 'as-loop' }),
  };
  const desc = h('p', { class: 'note' }, UNIVERSES[S.universe].desc);
  function draw() {
    S.universe = I.universe.value; S.goal = I.goal.value; S.tuning = I.tuning.value; S.useLoop = I.loop.checked; desc.textContent = UNIVERSES[S.universe].desc;
    const r = recommend({ gear, ...S });
    if (r.empty) { out.replaceChildren(empty('PAS ENCORE DE PROPOSITION', r.reason, h('a', { class: 'btn btn--solid', href: '#/archive/gear' }, 'ALLER AU MATÉRIEL'))); return; }
    const text = describeProposal(r, { ...S, gearName: (id) => gearName(byId.get(id)) });
    const label = `ASSISTANT · ${UNIVERSES[S.universe].label}${S.goal !== 'none' ? ' · ' + GOALS[S.goal] : ''}`;
    const steps = r.steps.map((s, i) => { const g = byId.get(s.gearId);
      return h('div', { class: `link${s.on ? '' : ' link--off'}`, 'data-step': s.role },
        h('div', { class: 'link__head' }, h('div', null, h('span', { class: 'link__idx', 'aria-hidden': 'true' }, String(i + 1).padStart(2, '0')), h('a', { class: 'ledger__title', href: `#/archive/gear/${s.gearId}` }, gearName(g)), h('span', { class: 'tag', style: { marginLeft: '10px' } }, s.roleLabel), s.on ? '' : h('span', { class: 'tag tag--solid', style: { marginLeft: '6px' } }, 'COUPÉE')),
          s.confidence === 'réglages' ? h('span', { class: 'muted' }, 'type déduit des réglages') : ''),
        s.set.length ? h('ul', { class: 'as-set' }, s.set.map((x) => h('li', null, h('b', null, `${x.name} ${Number.isInteger(x.value) ? x.value : x.value.toFixed(1)}`), h('span', { class: 'muted' }, ` — ${x.why}`)))) : '',
        s.why ? h('p', { class: 'note' }, s.why) : '', s.alternatives.length ? h('p', { class: 'muted' }, `Autre(s) du même type dans ton inventaire : ${s.alternatives.map((id) => gearName(byId.get(id))).join(', ')}`) : ''); });
    out.replaceChildren(
      h('div', { class: 'chain' }, steps),
      r.missing.length ? section('CE QUI MANQUE DANS TON INVENTAIRE', h('ul', { class: 'as-set' }, r.missing.map((m) => h('li', { 'data-missing': m.role }, h('b', null, `${m.label} ${m.need === 'essential' ? '(essentiel)' : ''}`), h('span', { class: 'muted' }, ` — ${m.text}`))))) : '',
      r.notes.length ? section('À SAVOIR', h('ul', { class: 'as-set' }, r.notes.map((n) => h('li', null, n)))) : '',
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn btn--solid', type: 'button', onclick: async () => { const c = await db.save('configs', emptyConfig({ name: label, tuning: S.tuning, tags: [S.universe], chain: toConfigChain(r.steps), notes: text })); toast('Configuration créée : tu peux la retoucher et la comparer.'); go(`/archive/config/${c.id}`); } }, 'ENREGISTRER COMME CONFIGURATION'),
        h('button', { class: 'btn', type: 'button', onclick: () => saveFile(new Blob([text + '\n'], { type: 'text/plain;charset=utf-8' }), `${label.replace(/[^\p{L}\p{N} ._-]/gu, '').trim()}.txt`) }, 'EXPORTER EN TEXTE')));
  }
  for (const el of [I.universe, I.goal, I.tuning, I.loop]) el.addEventListener('change', draw);
  draw();
  return h('div', { class: 'stack' }, h('p', { class: 'note' }, 'Propose une chaîne et des réglages de départ à partir de TON matériel EN SERVICE. Rien n’est inventé : ce qui manque est signalé, et seuls les potards déclarés sur tes fiches sont réglés.'),
    h('div', { class: 'form-grid', style: { '--cols': 4 } }, field('UNIVERS', I.universe), field('OBJECTIF', I.goal), field('ACCORDAGE', I.tuning), h('div', { class: 'field' }, h('label', { for: 'as-loop' }, 'AMPLI AVEC BOUCLE D’EFFETS'), I.loop)), desc, out);
}

// =================== PEDALBOARD : liste ===================
export async function boardsList(urls) {
  const boards = (await db.getAll('boards')).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const gear = new Map((await db.getAll('gear')).map((g) => [g.id, g]));
  const cards = [];
  for (const b of boards) {
    const rec = b.photoId ? await db.getBlobRec(b.photoId) : null; const u = rec?.blob && !rec.deletedAt ? URL.createObjectURL(rec.blob) : null; if (u) urls.push(u);
    const linked = b.markers.filter((m) => m.gearId && gear.get(m.gearId)).length;
    cards.push(h('a', { class: 'gearcard', href: `#/archive/board/${b.id}` }, h('div', { class: 'gearcard__ph' }, u ? h('img', { src: u, alt: '' }) : h('span', { class: 'display h2', 'aria-hidden': 'true' }, '▭')),
      h('div', { class: 'stack', style: { gap: '4px' } }, h('div', { class: 'ledger__title' }, untitled(b, 'PEDALIER')), h('div', { class: 'muted' }, `${b.markers.length} pédale(s) · ${linked} liée(s) à l’inventaire`))));
  }
  return h('div', { class: 'stack' }, h('div', { class: 'btn-row' }, h('button', { class: 'btn btn--solid', type: 'button', onclick: async () => { const b = await db.save('boards', emptyBoard({ name: 'NOUVEAU PEDALIER' })); go(`/archive/board/${b.id}`); } }, 'SCANNER UN PEDALIER')),
    cards.length ? h('div', { class: 'grid', style: { '--cols': 2 } }, cards) : empty('AUCUN PEDALIER', 'Prends ou importe une photo de ton pedalboard, pose un repère sur chaque pédale, relie-les à ton inventaire : tu obtiens ta chaîne de signal.'));
}

// =================== PEDALBOARD : éditeur ===================
export async function boardView({ id }) {
  const b = await db.get('boards', id);
  if (!b || b.deletedAt) return h('div', { class: 'empty' }, h('b', null, 'PEDALIER INTROUVABLE'), h('a', { class: 'btn', href: '#/archive/boards' }, 'Retour'));
  const gearAll = await db.getAll('gear'); const gearMap = new Map(gearAll.map((g) => [g.id, g]));
  let markers = (b.markers || []).map((m) => ({ ...m })), order = [...(b.order || [])], photoId = b.photoId; const urls = [];
  const norm = () => { order = order.filter((i) => markers.some((m) => m.id === i)); for (const m of markers) if (!order.includes(m.id)) order.push(m.id); };
  norm();
  const I = { name: h('input', { class: 'titleinput', type: 'text', value: b.name, placeholder: 'NOM DU PEDALIER', 'aria-label': 'Nom' }), notes: h('textarea', { 'aria-label': 'Notes', placeholder: 'Alimentation, câblage, ce qui est en boucle d’effets…' }, b.notes || '') };
  const save = autosaver('boards', id, () => ({ name: I.name.value.trim(), notes: I.notes.value, markers, order, photoId }));
  for (const el of Object.values(I)) { el.addEventListener('input', save.touch); el.addEventListener('change', save.touch); }
  const label = (m) => (m.gearId && gearMap.get(m.gearId) ? gearName(gearMap.get(m.gearId)) : m.label || 'NON IDENTIFIÉE');
  const num = (m) => String(order.indexOf(m.id) + 1);

  // ----- photo + repères -----
  const stage = h('div', { class: 'bd-stage', 'data-board-stage': '' }), photoBox = h('div', { class: 'stack' });
  async function drawPhoto() {
    const rec = photoId ? await db.getBlobRec(photoId) : null; const u = rec?.blob && !rec.deletedAt ? URL.createObjectURL(rec.blob) : null; if (u) urls.push(u);
    stage.replaceChildren(); stage.classList.toggle('bd-stage--empty', !u);
    if (u) { const img = h('img', { src: u, alt: 'Photo du pedalier', draggable: false }); stage.append(img); drawMarkers(); stage.onclick = (e) => { if (e.target !== img) return; const r = img.getBoundingClientRect(); addMarker((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); }; }
    else stage.append(h('p', { class: 'muted' }, 'AUCUNE PHOTO — ajoute-en une pour poser des repères, ou ajoute les pédales à la main plus bas.'));
  }
  function drawMarkers() {
    stage.querySelectorAll('.bd-mark').forEach((n) => n.remove());
    for (const m of markers) { if (m.x == null) continue;
      const el = h('button', { type: 'button', class: `bd-mark${m.gearId && gearMap.get(m.gearId) ? '' : ' bd-mark--free'}`, style: { left: `${m.x * 100}%`, top: `${m.y * 100}%` }, 'data-marker': m.id, 'aria-label': `Repère ${num(m)} : ${label(m)}` }, num(m));
      let drag = null;
      el.addEventListener('pointerdown', (e) => { e.stopPropagation(); drag = { x: e.clientX, y: e.clientY, moved: false }; el.setPointerCapture(e.pointerId); });
      el.addEventListener('pointermove', (e) => { if (!drag) return; if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return; drag.moved = true; const r = stage.querySelector('img').getBoundingClientRect(); m.x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); m.y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)); el.style.left = `${m.x * 100}%`; el.style.top = `${m.y * 100}%`; });
      el.addEventListener('pointerup', () => { if (drag?.moved) save.touch(); else if (drag) editMarker(m); drag = null; });
      el.addEventListener('click', (e) => e.stopPropagation());
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); editMarker(m); } });
      stage.append(el); }
  }
  const addMarker = (x, y) => { const m = { id: `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, x, y, gearId: null, label: '' }; markers.push(m); order.push(m.id); save.touch(); redraw(); editMarker(m, true); };
  const pedals = gearAll.filter((g) => g.category !== 'guitar').sort((a, b2) => (a.category + a.name).localeCompare(b2.category + b2.name));
  function editMarker(m, isNew = false) {
    const sel = selectEl([['', '— non identifiée / pas dans l’inventaire —'], ...pedals.map((g) => [g.id, `${catLabel(g.category)} · ${gearName(g)}${markers.some((o) => o !== m && o.gearId === g.id) ? ' (déjà placée)' : ''}`])], m.gearId || '', { 'aria-label': 'Matériel de l’inventaire' });
    const lab = h('input', { type: 'text', value: m.label || '', placeholder: 'Nom si tu ne sais pas laquelle (ex. « fuzz orange »)', 'aria-label': 'Nom libre' });
    modal({ title: isNew ? 'QUELLE PÉDALE ?' : `REPÈRE ${num(m)}`,
      body: h('div', { class: 'stack' }, h('p', { class: 'note' }, 'Choisis la fiche correspondante dans ton inventaire. Rien n’est deviné à ta place.'), field('FICHE DE L’INVENTAIRE', sel), field('NOM LIBRE', lab)),
      actions: [{ id: 'del', label: 'RETIRER LE REPÈRE', run: () => { markers = markers.filter((x) => x !== m); norm(); save.touch(); redraw(); } }, { id: 'cancel', label: 'ANNULER', run: () => { if (isNew && !m.gearId && !m.label) { markers = markers.filter((x) => x !== m); norm(); save.touch(); redraw(); } } },
        { id: 'ok', label: 'VALIDER', primary: true, run: () => { m.gearId = sel.value || null; m.label = lab.value.trim(); save.touch(); redraw(); } }] });
  }

  // ----- chaîne -----
  const chainBox = h('div', { class: 'stack' });
  const move = (i, d) => { const j = i + d; if (j < 0 || j >= order.length) return; [order[i], order[j]] = [order[j], order[i]]; save.touch(); redraw(); };
  function drawChain() {
    const list = order.map((mid) => markers.find((m) => m.id === mid)).filter(Boolean);
    chainBox.replaceChildren(
      h('div', { class: 'btn-row' }, h('button', { class: 'btn btn--sm', type: 'button', onclick: () => sortBy((m) => m.x) }, 'GAUCHE → DROITE'), h('button', { class: 'btn btn--sm', type: 'button', onclick: () => sortBy((m) => -m.x) }, 'DROITE → GAUCHE'), h('button', { class: 'btn btn--sm', type: 'button', onclick: () => sortBy((m) => { const r = classify(gearMap.get(m.gearId)).role; return r ? ORDER[r] : 99; }) }, 'ORDRE DU SIGNAL TYPIQUE'),
        h('button', { class: 'btn btn--sm', type: 'button', onclick: () => { const m = { id: `m${Date.now().toString(36)}`, x: null, y: null, gearId: null, label: '' }; markers.push(m); order.push(m.id); save.touch(); redraw(); editMarker(m, true); } }, '+ PÉDALE SANS PHOTO')),
      list.length ? h('div', { class: 'chain' }, list.map((m, i) => { const g = gearMap.get(m.gearId);
        return h('div', { class: 'link', 'data-chain': m.id }, h('div', { class: 'link__head' }, h('div', null, h('span', { class: 'link__idx', 'aria-hidden': 'true' }, String(i + 1).padStart(2, '0')), h('span', { class: 'ledger__title' }, label(m)), g ? h('span', { class: 'tag', style: { marginLeft: '10px' } }, catLabel(g.category)) : h('span', { class: 'tag tag--solid', style: { marginLeft: '10px' } }, 'NON LIÉE')),
          h('div', { class: 'btn-row' }, h('button', { class: 'btn btn--sm', type: 'button', onclick: () => editMarker(m) }, g ? 'CHANGER' : 'LIER'),
            !g && m.label ? h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { const ng = await db.save('gear', emptyGear({ name: m.label, category: 'pedal' })); gearAll.push(ng); gearMap.set(ng.id, ng); pedals.push(ng); m.gearId = ng.id; save.touch(); toast('Fiche créée dans l’inventaire : complète ses réglages dans MATÉRIEL.'); redraw(); } }, 'CRÉER LA FICHE') : '',
            h('button', { class: 'btn btn--sm btn--icon', type: 'button', 'aria-label': 'Monter', disabled: i === 0, onclick: () => move(i, -1) }, '↑'), h('button', { class: 'btn btn--sm btn--icon', type: 'button', 'aria-label': 'Descendre', disabled: i === list.length - 1, onclick: () => move(i, 1) }, '↓'),
            h('button', { class: 'btn btn--sm btn--icon', type: 'button', 'aria-label': 'Retirer', onclick: () => { markers = markers.filter((x) => x !== m); norm(); save.touch(); redraw(); } }, '✕')))); })) : empty('CHAÎNE VIDE', 'Touche la photo pour poser un repère sur chaque pédale.'));
  }
  function sortBy(key) { const ms = new Map(markers.map((m) => [m.id, m])); order = [...order].sort((a, c) => { const A = ms.get(a), C = ms.get(c); const ka = A.x == null && !A.gearId ? 1e9 : key(A) ?? 1e9, kc = C.x == null && !C.gearId ? 1e9 : key(C) ?? 1e9; return ka - kc; }); save.touch(); redraw(); }
  function redraw() { drawMarkers(); drawChain(); }

  const photoBtns = h('div', { class: 'btn-row' },
    h('button', { class: 'btn btn--sm', type: 'button', onclick: () => setPhoto(false) }, 'IMPORTER UNE PHOTO'), h('button', { class: 'btn btn--sm', type: 'button', onclick: () => setPhoto(true) }, 'PRENDRE UNE PHOTO'));
  async function setPhoto(camera) { const f = await pickFile('image/*', camera ? { capture: 'environment' } : {}); if (!f) return; const small = await shrinkImage(f, 1400); const rec = await db.saveBlob({ blob: small, kind: 'image', name: `Pedalier ${I.name.value}` }); if (photoId) await db.trash('blobs', photoId); photoId = rec.id; save.touch(); await drawPhoto(); }
  photoBox.append(h('p', { class: 'note' }, 'Reconnaissance automatique : non disponible hors connexion, donc non simulée. Identification assistée : touche une pédale sur la photo pour poser un repère, puis relie-la à ta fiche. Glisse un repère pour le déplacer.'), photoBtns, stage);
  await drawPhoto(); drawChain();

  const node = h('div', { class: 'stack', style: { gap: '28px' } },
    h('div', null, h('div', { class: 'crumb' }, h('a', { href: '#/archive/boards' }, '03 — TONE ARCHIVE'), ' / PEDALIER'), h('div', { class: 'formhead' }, h('div', { style: { flex: '1 1 380px' } }, I.name), save.status)),
    section('PHOTO ET REPÈRES', photoBox), section('CHAÎNE DE SIGNAL (de la guitare vers l’ampli)', chainBox), section('NOTES', I.notes),
    section('ACTIONS', h('div', { class: 'btn-row' },
      h('button', { class: 'btn btn--solid', type: 'button', onclick: async () => { await save.flush(); const list = order.map((mid) => markers.find((m) => m.id === mid)).filter((m) => m && gearMap.get(m.gearId)); const skipped = markers.length - list.length;
        if (!list.length) { toast('Aucune pédale liée à l’inventaire : relie au moins une fiche.', { error: true }); return; }
        const c = await db.save('configs', emptyConfig({ name: `${I.name.value.trim() || 'PEDALIER'} · CONFIGURATION`, chain: list.map((m) => ({ gearId: m.gearId, on: true, values: midValues(gearMap.get(m.gearId)), note: '' })), notes: `Créée depuis le pedalier « ${I.name.value.trim()} ».${skipped ? ` ${skipped} pédale(s) non liée(s) ignorée(s).` : ''}` }));
        toast(skipped ? `Configuration créée (${skipped} pédale(s) non liée(s) ignorée(s)).` : 'Configuration créée.'); go(`/archive/config/${c.id}`); } }, 'CRÉER UNE CONFIGURATION'),
      h('button', { class: 'btn', type: 'button', onclick: async () => { if (!(await confirmBox({ title: 'SUPPRIMER LE PEDALIER', message: 'Il ira dans la corbeille (la photo avec).', confirmLabel: 'SUPPRIMER' }))) return; save.dispose(); await db.trash('boards', id); toast('Pedalier placé dans la corbeille.', { action: { label: 'ANNULER', run: async () => { await db.untrash('boards', id); go(`/archive/board/${id}`); } } }); go('/archive/boards'); } }, 'SUPPRIMER'))));
  return { node, title: untitled(b, 'Pedalier'), cleanup: () => { save.dispose(); urls.forEach(URL.revokeObjectURL); } };
}
