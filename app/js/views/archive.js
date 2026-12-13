// 03 — TONE ARCHIVE : matériel physique, configurations (chaîne de signal) et comparaison.
import { h, fmtDate } from '../lib/dom.js';
import * as db from '../lib/db.js';
import { route, go } from '../router.js';
import { SPACES, GEAR_CATEGORIES, catLabel, emptyGear, emptyConfig, newControls, untitled, spaceLabel, parseTags } from '../lib/models.js';
import { pageHead, section, ledger, ledgerRow, empty, field, selectEl, toast, confirmBox, tags } from '../ui/common.js';
import { autosaver } from '../ui/autosave.js';
import { takesPanel } from '../ui/takes.js';
import { shrinkImage } from '../ui/photos.js';
import { audioPlayer, stopAllPlayers } from '../ui/waveform.js';
import { knobRow } from '../ui/knobs.js';
import { pickFile } from '../lib/platform.js';
import { TUNINGS, tuningById } from '../audio/theory.js';
import { assistantTool, boardsList, boardView } from './archiveTools.js';

const TUNING_OPTIONS = TUNINGS.map((t) => [t.id, t.label]);
const SPACE_OPTIONS = [['', '— aucun —'], ...Object.values(SPACES).map((s) => [s.id, s.label])];
const CAT_OPTIONS = GEAR_CATEGORIES.map((c) => [c.id, c.label]);
const GEAR_STATUS = ['EN SERVICE', 'EN RÉPARATION', 'EN VENTE', 'VENDU'];

const gearName = (g) => (g ? `${g.brand ? g.brand + ' ' : ''}${g.name || 'SANS NOM'}`.trim() : 'MATÉRIEL SUPPRIMÉ');

async function photoUrl(photoId) {
  if (!photoId) return null;
  const b = await db.getBlobRec(photoId);
  return b?.blob && !b.deletedAt ? URL.createObjectURL(b.blob) : null;
}

// ---------- Liste ----------
async function archiveView({ tab = 'gear' }) {
  if (!['gear', 'configs', 'compare', 'assistant', 'boards'].includes(tab)) tab = 'gear';
  const urls = [];
  const body = h('div', { class: 'stack' });

  if (tab === 'gear') {
    const gear = (await db.getAll('gear')).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    for (const cat of GEAR_CATEGORIES) {
      const items = gear.filter((g) => g.category === cat.id);
      if (!items.length) continue;
      const cards = [];
      for (const g of items) {
        const u = await photoUrl(g.photoId); if (u) urls.push(u);
        cards.push(h('a', { class: 'gearcard', href: `#/archive/gear/${g.id}` },
          h('div', { class: 'gearcard__ph' }, u ? h('img', { src: u, alt: '' }) : h('span', { class: 'display h2', 'aria-hidden': 'true' }, (g.name || '?')[0].toUpperCase())),
          h('div', { class: 'stack', style: { gap: '4px' } }, h('div', { class: 'ledger__title' }, g.name || 'SANS NOM'), h('div', { class: 'muted' }, [g.brand, g.status !== 'EN SERVICE' ? g.status : null].filter(Boolean).join(' · ') || ' '))));
      }
      body.append(section(`${cat.label} (${items.length})`, h('div', { class: 'grid', style: { '--cols': 2 } }, cards)));
    }
    if (!gear.length) body.append(empty('AUCUN MATÉRIEL', 'Ajoute tes guitares, ampli, baffle et pédales : chaque fiche garde ses réglages et sa photo.'));
    const addGear = async () => { const g = await db.save('gear', emptyGear({ name: 'NOUVEAU MATÉRIEL' })); go(`/archive/gear/${g.id}`); };
    body.prepend(h('div', { class: 'btn-row' }, h('button', { class: 'btn btn--solid', type: 'button', onclick: addGear }, 'AJOUTER UN MATÉRIEL')));
  } else if (tab === 'configs') {
    const cfgs = (await db.getAll('configs')).sort((a, b) => (Number(!!b.favorite) - Number(!!a.favorite)) || ((b.updatedAt || 0) - (a.updatedAt || 0)));
    const gear = new Map((await db.getAll('gear')).map((g) => [g.id, g]));
    body.append(h('div', { class: 'btn-row' }, h('button', { class: 'btn btn--solid', type: 'button', onclick: async () => { const c = await db.save('configs', emptyConfig({ name: 'NOUVELLE CONFIGURATION' })); go(`/archive/config/${c.id}`); } }, 'NOUVELLE CONFIGURATION')),
      cfgs.length ? ledger(cfgs.map((c) => ledgerRow({ href: `#/archive/config/${c.id}`, title: untitled(c), star: c.favorite, meta: [c.space ? spaceLabel(c.space) : null, gear.get(c.guitarId) ? gear.get(c.guitarId).name : null, `${c.chain?.length || 0} maillons`].filter(Boolean).join(' · ') })))
        : empty('AUCUNE CONFIGURATION', 'Une configuration = une guitare + une chaîne de pédales/ampli avec tous les réglages. Sauvegarde ton son pour le retrouver.'));
  } else if (tab === 'assistant') {
    body.append(await assistantTool());
  } else if (tab === 'boards') {
    body.append(await boardsList(urls));
  } else {
    body.append(await compareTool());
  }
  const tabs = h('div', { class: 'tabs', role: 'tablist' }, [['gear', 'MATÉRIEL'], ['configs', 'CONFIGURATIONS'], ['assistant', 'ASSISTANT'], ['boards', 'PEDALIERS'], ['compare', 'COMPARER']].map(([k, label]) => h('a', { class: 'tab', role: 'tab', href: `#/archive/${k}`, 'aria-selected': String(k === tab), style: { display: 'inline-flex', alignItems: 'center' } }, label)));
  return { node: h('div', null, pageHead({ num: '03', title: 'Tone Archive', subtitle: 'Matériel, effets et configurations' }), tabs, body), title: 'Tone Archive', cleanup: () => { urls.forEach(URL.revokeObjectURL); stopAllPlayers(); } };
}

// ---------- Fiche matériel ----------
async function gearView({ id }) {
  const g = await db.get('gear', id);
  if (!g || g.deletedAt) return h('div', { class: 'empty' }, h('b', null, 'MATÉRIEL INTROUVABLE'), h('a', { class: 'btn', href: '#/archive/gear' }, 'Retour'));
  let controls = (g.controls || []).map((c) => ({ ...c }));
  let photoId = g.photoId;
  const urls = [];
  const I = {
    name: h('input', { class: 'titleinput', type: 'text', value: g.name, placeholder: 'NOM DU MATÉRIEL', 'aria-label': 'Nom' }),
    brand: h('input', { type: 'text', value: g.brand || '', placeholder: 'Marque' }),
    category: selectEl(CAT_OPTIONS, g.category),
    status: selectEl(GEAR_STATUS, g.status || 'EN SERVICE'),
    tuning: selectEl([['', '—'], ...TUNING_OPTIONS], g.defaultTuning || ''),
    notes: h('textarea', { 'aria-label': 'Notes', placeholder: 'Particularités, modifications, réglages de départ, souvenirs d’achat…' }, g.notes || ''),
  };
  const save = autosaver('gear', id, () => ({ name: I.name.value.trim(), brand: I.brand.value.trim(), category: I.category.value, status: I.status.value, defaultTuning: I.tuning.value || null, notes: I.notes.value, controls, photoId }));
  for (const el of Object.values(I)) { el.addEventListener('input', save.touch); el.addEventListener('change', save.touch); }

  const photoBox = h('div', { class: 'photo-up' });
  async function drawPhoto() {
    const u = await photoUrl(photoId); if (u) urls.push(u);
    photoBox.replaceChildren(h('div', { class: 'gearcard__ph', style: { width: '100%', height: 'auto', aspectRatio: '4 / 3', maxWidth: '360px' } }, u ? h('img', { src: u, alt: `Photo de ${g.name}` }) : h('span', { class: 'muted' }, 'AUCUNE PHOTO')),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => {
          const f = await pickFile('image/*'); if (!f) return;
          const small = await shrinkImage(f);
          const rec = await db.saveBlob({ blob: small, kind: 'image', name: `Photo ${g.name}` });
          if (photoId) await db.trash('blobs', photoId);
          photoId = rec.id; save.touch(); await drawPhoto();
        } }, u ? 'CHANGER LA PHOTO' : 'AJOUTER UNE PHOTO'),
        u ? h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { await db.trash('blobs', photoId); photoId = null; save.touch(); await drawPhoto(); } }, 'RETIRER') : ''));
  }
  const ctrlBox = h('div', { class: 'stack' });
  function drawCtrls() {
    ctrlBox.replaceChildren(
      controls.length ? h('div', { class: 'stack', style: { gap: '8px' } }, controls.map((c, i) => h('div', { class: 'row', style: { flexWrap: 'nowrap' } },
        h('input', { type: 'text', value: c.name, 'aria-label': `Nom du réglage ${i + 1}`, style: { flex: 1 }, oninput: (e) => { c.name = e.target.value; save.touch(); } }),
        h('button', { class: 'btn btn--sm btn--icon', type: 'button', 'aria-label': 'Monter', disabled: i === 0, onclick: () => { [controls[i - 1], controls[i]] = [controls[i], controls[i - 1]]; save.touch(); drawCtrls(); } }, '↑'),
        h('button', { class: 'btn btn--sm btn--icon', type: 'button', 'aria-label': 'Supprimer le réglage', onclick: () => { controls.splice(i, 1); save.touch(); drawCtrls(); } }, '✕'))))
        : h('p', { class: 'muted' }, 'Aucun réglage défini (normal pour un baffle). Ajoute les potentiomètres de ce matériel.'),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn btn--sm', type: 'button', onclick: () => { controls.push({ id: `c${Date.now().toString(36)}`, name: 'Réglage', min: 0, max: 10 }); save.touch(); drawCtrls(); } }, '+ RÉGLAGE'),
        h('button', { class: 'btn btn--sm', type: 'button', onclick: () => { controls = newControls(I.category.value); save.touch(); drawCtrls(); } }, 'RÉGLAGES PAR DÉFAUT DE LA CATÉGORIE')));
  }
  drawPhoto(); drawCtrls();
  const node = h('div', { class: 'stack', style: { gap: '28px' } },
    h('div', null, h('div', { class: 'crumb' }, h('a', { href: '#/archive/gear' }, '03 — TONE ARCHIVE'), ' / MATÉRIEL'), h('div', { class: 'formhead' }, h('div', { style: { flex: '1 1 380px' } }, I.name), save.status)),
    h('div', { class: 'form-grid', style: { '--cols': 4 } }, field('MARQUE', I.brand), field('CATÉGORIE', I.category), field('ÉTAT', I.status), field('ACCORDAGE HABITUEL', I.tuning)),
    h('div', { class: 'grid', style: { '--cols': 2 } }, section('PHOTO', photoBox), section('RÉGLAGES DISPONIBLES', ctrlBox)),
    section('NOTES', I.notes),
    section('ACTIONS', h('button', { class: 'btn', type: 'button', onclick: async () => {
      const used = (await db.getAll('configs')).filter((c) => c.guitarId === id || (c.chain || []).some((l) => l.gearId === id)).length;
      if (!(await confirmBox({ title: 'SUPPRIMER LE MATÉRIEL', message: used ? `Ce matériel est utilisé dans ${used} configuration(s) : elles garderont une mention « matériel supprimé ». Il ira dans la corbeille.` : 'Il ira dans la corbeille.', confirmLabel: 'SUPPRIMER' }))) return;
      save.dispose(); await db.trash('gear', id); toast('Matériel placé dans la corbeille.', { action: { label: 'ANNULER', run: async () => { await db.untrash('gear', id); go(`/archive/gear/${id}`); } } }); go('/archive/gear');
    } }, 'SUPPRIMER')));
  return { node, title: gearName(g), cleanup: () => { save.dispose(); urls.forEach(URL.revokeObjectURL); } };
}

// ---------- Fiche configuration ----------
async function configView({ id }) {
  const c = await db.get('configs', id);
  if (!c || c.deletedAt) return h('div', { class: 'empty' }, h('b', null, 'CONFIGURATION INTROUVABLE'), h('a', { class: 'btn', href: '#/archive/configs' }, 'Retour'));
  const gearAll = await db.getAll('gear');
  const gearMap = new Map(gearAll.map((g) => [g.id, g]));
  const trashedGear = new Map((await db.getAll('gear', { deleted: 'only' })).map((g) => [g.id, g]));
  const guitars = gearAll.filter((g) => g.category === 'guitar');
  let chain = (c.chain || []).map((l) => ({ ...l, values: { ...(l.values || {}) } }));
  const I = {
    name: h('input', { class: 'titleinput', type: 'text', value: c.name, placeholder: 'NOM DE LA CONFIGURATION', 'aria-label': 'Nom' }),
    space: selectEl(SPACE_OPTIONS, c.space || ''),
    guitar: selectEl([['', '— aucune —'], ...guitars.map((g) => [g.id, gearName(g)])], c.guitarId || ''),
    tuning: selectEl(TUNING_OPTIONS, c.tuning || 'standard'),
    pickup: h('input', { type: 'text', value: c.pickup || '', placeholder: 'Micro / position : manche, chevalet, milieu…' }),
    tags: h('input', { type: 'text', value: (c.tags || []).join(', '), placeholder: 'sludge, mur de son, clair…' }),
    notes: h('textarea', { 'aria-label': 'Notes', placeholder: 'Placement du micro, pièce, ce qui marche en répète, ce qui sature trop…' }, c.notes || ''),
  };
  const save = autosaver('configs', id, () => ({ name: I.name.value.trim(), space: I.space.value || null, guitarId: I.guitar.value || null, tuning: I.tuning.value, pickup: I.pickup.value.trim(), tags: parseTags(I.tags.value), notes: I.notes.value, chain }));
  for (const el of Object.values(I)) { el.addEventListener('input', save.touch); el.addEventListener('change', save.touch); }

  // Une guitare choisie propose son accordage habituel si la configuration n'en a pas encore été modifiée.
  I.guitar.addEventListener('change', () => { const g = gearMap.get(I.guitar.value); if (g?.defaultTuning && I.tuning.value === 'standard') { I.tuning.value = g.defaultTuning; save.touch(); } });

  const chainBox = h('div', { class: 'stack' });
  const addSel = h('select', { 'aria-label': 'Matériel à ajouter' });
  const chainable = gearAll.filter((g) => g.category !== 'guitar').sort((a, b) => (a.category + a.name).localeCompare(b.category + b.name));
  addSel.append(h('option', { value: '' }, '— ajouter à la chaîne —'), ...chainable.map((g) => h('option', { value: g.id }, `${catLabel(g.category)} · ${gearName(g)}`)));
  function drawChain() {
    chainBox.replaceChildren();
    if (!chain.length) chainBox.append(empty('CHAÎNE VIDE', chainable.length ? 'Ajoute dans l’ordre du signal : de la guitare vers l’ampli, puis le baffle et le micro.' : 'Crée d’abord du matériel dans MATÉRIEL (pédales, ampli, baffle…).'));
    const box = h('div', { class: 'chain' });
    chain.forEach((l, i) => {
      const g = gearMap.get(l.gearId) || trashedGear.get(l.gearId);
      const missing = !gearMap.get(l.gearId);
      box.append(h('div', { class: `link${l.on === false ? ' link--off' : ''}` },
        h('div', { class: 'link__head' },
          h('div', null, h('span', { class: 'link__idx', 'aria-hidden': 'true' }, String(i + 1).padStart(2, '0')), h('span', { class: 'ledger__title' }, gearName(g)), g ? h('span', { class: 'tag', style: { marginLeft: '10px' } }, catLabel(g.category)) : '', missing ? h('span', { class: 'tag tag--solid', style: { marginLeft: '6px' } }, 'SUPPRIMÉ') : ''),
          h('div', { class: 'btn-row' },
            h('button', { class: 'btn btn--sm', type: 'button', 'aria-pressed': String(l.on !== false), onclick: () => { l.on = l.on === false; save.touch(); drawChain(); } }, l.on === false ? 'OFF' : 'ON'),
            h('button', { class: 'btn btn--sm btn--icon', type: 'button', 'aria-label': 'Monter', disabled: i === 0, onclick: () => { [chain[i - 1], chain[i]] = [chain[i], chain[i - 1]]; save.touch(); drawChain(); } }, '↑'),
            h('button', { class: 'btn btn--sm btn--icon', type: 'button', 'aria-label': 'Descendre', disabled: i === chain.length - 1, onclick: () => { [chain[i + 1], chain[i]] = [chain[i], chain[i + 1]]; save.touch(); drawChain(); } }, '↓'),
            h('button', { class: 'btn btn--sm btn--icon', type: 'button', 'aria-label': 'Retirer de la chaîne', onclick: () => { chain.splice(i, 1); save.touch(); drawChain(); } }, '✕'))),
        g?.controls?.length ? knobRow(g.controls, l.values, { onChange: (cid, v) => { l.values[cid] = v; save.touch(); } }) : '',
        h('input', { type: 'text', value: l.note || '', placeholder: 'Note : position d’un switch, micro utilisé, cab off-axis…', 'aria-label': 'Note du maillon', oninput: (e) => { l.note = e.target.value; save.touch(); } })));
    });
    if (chain.length) chainBox.append(box);
    chainBox.append(h('div', { class: 'btn-row' }, addSel, h('button', { class: 'btn btn--sm btn--solid', type: 'button', onclick: () => {
      const g = gearMap.get(addSel.value); if (!g) return;
      const values = {}; for (const ctl of g.controls || []) values[ctl.id] = (ctl.max - ctl.min) / 2 + ctl.min;
      chain.push({ gearId: g.id, on: true, values, note: '' }); save.touch(); addSel.value = ''; drawChain();
    } }, '+ AJOUTER')));
  }
  drawChain();
  let fav = !!c.favorite;
  const favBtn = h('button', { class: 'btn', type: 'button', 'aria-pressed': String(fav), onclick: async () => { fav = !fav; favBtn.setAttribute('aria-pressed', String(fav)); await db.patch('configs', id, { favorite: fav }); } }, '★ FAVORITE');
  const node = h('div', { class: 'stack', style: { gap: '28px' } },
    h('div', null, h('div', { class: 'crumb' }, h('a', { href: '#/archive/configs' }, '03 — TONE ARCHIVE'), ' / CONFIGURATION'), h('div', { class: 'formhead' }, h('div', { style: { flex: '1 1 380px' } }, I.name), h('div', { class: 'btn-row' }, save.status, favBtn))),
    h('div', { class: 'form-grid', style: { '--cols': 3 } }, field('GUITARE', I.guitar), field('ACCORDAGE', I.tuning), field('ESPACE', I.space), field('MICRO / POSITION', I.pickup), field('TAGS', I.tags)),
    section('CHAÎNE DE SIGNAL', chainBox),
    section('PRISES DE RÉFÉRENCE', takesPanel({ store: 'configs', id, field: 'refTakes' })),
    section('NOTES', I.notes),
    section('ACTIONS', h('div', { class: 'btn-row' },
      h('button', { class: 'btn', type: 'button', onclick: async () => { await save.flush(); const cur = await db.get('configs', id); const copy = await db.save('configs', { ...cur, id: undefined, rev: 0, createdAt: undefined, name: `${untitled(cur)} (VARIANTE)`, refTakes: [], favorite: false }); toast('Variante créée : modifie un réglage puis compare les deux.'); go(`/archive/config/${copy.id}`); } }, 'DUPLIQUER EN VARIANTE'),
      h('a', { class: 'btn', href: `#/archive/compare?a=${id}` }, 'COMPARER AVEC…'),
      h('button', { class: 'btn', type: 'button', onclick: async () => { if (!(await confirmBox({ title: 'SUPPRIMER LA CONFIGURATION', message: 'Elle ira dans la corbeille.', confirmLabel: 'SUPPRIMER' }))) return; save.dispose(); await db.trash('configs', id); toast('Configuration placée dans la corbeille.', { action: { label: 'ANNULER', run: async () => { await db.untrash('configs', id); go(`/archive/config/${id}`); } } }); go('/archive/configs'); } }, 'SUPPRIMER'))));
  return { node, title: untitled(c, 'Configuration'), cleanup: () => { save.dispose(); stopAllPlayers(); } };
}

// ---------- Comparaison de configurations ----------
export function diffConfigs(A, B, gearMap) {
  const rows = [];
  const push = (label, a, b) => rows.push({ label, a: a ?? '—', b: b ?? '—', diff: String(a ?? '') !== String(b ?? '') });
  push('Guitare', gearMap.get(A.guitarId) ? gearName(gearMap.get(A.guitarId)) : null, gearMap.get(B.guitarId) ? gearName(gearMap.get(B.guitarId)) : null);
  push('Accordage', tuningById(A.tuning).label, tuningById(B.tuning).label);
  push('Micro / position', A.pickup || null, B.pickup || null);
  const idsOf = (cfg) => [...new Set((cfg.chain || []).map((l) => l.gearId))];
  const all = [...new Set([...idsOf(A), ...idsOf(B)])];
  for (const gid of all) {
    const g = gearMap.get(gid);
    const la = (A.chain || []).find((l) => l.gearId === gid), lb = (B.chain || []).find((l) => l.gearId === gid);
    const name = gearName(g);
    if (!la || !lb) { rows.push({ label: name, a: la ? 'présent' : 'absent', b: lb ? 'présent' : 'absent', diff: true, only: true }); continue; }
    push(`${name} — état`, la.on === false ? 'OFF' : 'ON', lb.on === false ? 'OFF' : 'ON');
    for (const ctl of g?.controls || []) push(`${name} — ${ctl.name}`, la.values?.[ctl.id], lb.values?.[ctl.id]);
    if ((la.note || '') !== (lb.note || '')) push(`${name} — note`, la.note || null, lb.note || null);
  }
  const posA = idsOf(A).filter((x) => idsOf(B).includes(x)), posB = idsOf(B).filter((x) => idsOf(A).includes(x));
  if (posA.join() !== posB.join()) rows.push({ label: 'Ordre de la chaîne', a: posA.map((x) => gearName(gearMap.get(x))).join(' → '), b: posB.map((x) => gearName(gearMap.get(x))).join(' → '), diff: true });
  return rows;
}

async function compareTool() {
  const cfgs = (await db.getAll('configs')).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const gearMap = new Map((await db.getAll('gear', { deleted: true })).map((g) => [g.id, g]));
  const q = new URLSearchParams(location.hash.split('?')[1] || '');
  const S = { a: q.get('a') || '', b: q.get('b') || '' };
  const out = h('div', { class: 'stack', style: { gap: '26px' } });
  const mk = (label, key) => selectEl([['', '— choisir —'], ...cfgs.map((c) => [c.id, untitled(c)])], S[key], { 'aria-label': label, onchange: (e) => { S[key] = e.target.value; draw(); } });
  function draw() {
    out.replaceChildren();
    const A = cfgs.find((c) => c.id === S.a), B = cfgs.find((c) => c.id === S.b);
    if (!A || !B) { out.append(empty('CHOISIS DEUX CONFIGURATIONS', cfgs.length < 2 ? 'Il faut au moins deux configurations (duplique-en une en variante).' : 'Les différences de réglages ressortent en ivoire.')); return; }
    const rows = diffConfigs(A, B, gearMap);
    const nd = rows.filter((r) => r.diff).length;
    out.append(
      section(`${nd} DIFFÉRENCE${nd > 1 ? 'S' : ''}`, h('div', { style: { overflowX: 'auto' } }, h('table', { class: 'data' }, h('thead', null, h('tr', null, ['', untitled(A), untitled(B)].map((t) => h('th', null, t)))),
        h('tbody', null, rows.map((r) => h('tr', { class: `${r.diff ? 'diff' : ''}${r.only ? ' only' : ''}` }, h('td', null, r.label), h('td', null, String(r.a)), h('td', null, String(r.b)))))))),
      ...((A.refTakes?.length || B.refTakes?.length) ? [section('PRISES DE RÉFÉRENCE', h('div', { class: 'ab' }, [A, B].map((cfg) => h('div', { class: 'stack' }, h('div', { class: 'kicker' }, untitled(cfg)), cfg.refTakes?.[0] ? audioPlayer(cfg.refTakes[0]) : h('p', { class: 'muted' }, 'Aucune prise de référence.')))))] : []));
  }
  const root = h('div', { class: 'stack', style: { gap: '24px' } }, h('div', { class: 'ab' }, field('CONFIGURATION A', mk('Configuration A', 'a')), field('CONFIGURATION B', mk('Configuration B', 'b'))), out);
  draw();
  return root;
}

export function registerArchive() {
  route('/archive', () => 'archive', () => archiveView({}));
  route('/archive/gear/:id', () => 'archive', gearView);
  route('/archive/config/:id', () => 'archive', configView);
  route('/archive/board/:id', () => 'archive', boardView);
  route('/archive/:tab', () => 'archive', archiveView);
}
