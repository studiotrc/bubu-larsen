// Panneau VERSIONS (riff ou morceau) : enregistrer, comparer (paramètres, tablature mesure par mesure, écoute A/B), restaurer.
import { h, fmtDate, fmtTime } from '../lib/dom.js';
import * as V from '../lib/versions.js';
import { diffFields, diffTabs, diffSongs, RIFF_FIELDS } from '../tab/diff.js';
import { toText } from '../tab/export.js';
import { noteEvents, renderEvents } from '../tab/events.js';
import { playFloat, stopSynth } from '../audio/synth.js';
import { toast, confirmBox, promptBox, selectEl } from './common.js';
import { refresh } from '../router.js';

const SR = 44100;
const when = (t) => `${fmtDate(t)} ${fmtTime(t)}`;
export function playTab(tab) {
  stopSynth();
  const { events, total } = noteEvents(tab);
  if (!events.length) { toast('Rien à écouter dans cette version (pas de notes).', { error: true }); return; }
  playFloat(renderEvents(events, SR, { instrument: 'heavy', length: total, tail: 0.8 }), SR);
}

/**
 * store : 'riffs' | 'songs' ; flush() : enregistre les champs en cours avant de capturer ;
 * tabOf(version) : tablature (ou null) à écouter / comparer pour une version (ou l'état actuel).
 * titles : Map riffId → titre (comparaison de morceaux).
 */
export function versionsPanel({ store, id, flush = async () => {}, tabOf = (v) => v.state.tabData || null, titles = new Map() }) {
  const list = h('div', { class: 'stack', style: { gap: '10px' } });
  const compare = h('div', { class: 'stack', style: { gap: '14px' } });
  const label = h('input', { type: 'text', placeholder: 'Nom de la version (ex. « avant le break »)', 'aria-label': 'Nom de la version', style: { flex: '1 1 260px' } });
  let selA = null, selB = null;

  async function draw() {
    const vs = await V.listVersions(store, id);
    list.replaceChildren(vs.length ? '' : h('p', { class: 'muted' }, 'Aucune version enregistrée. Enregistre-en une avant de modifier le riff : tu pourras comparer et revenir en arrière sans rien perdre.'));
    for (const v of vs) {
      list.append(h('div', { class: 'ver', 'data-vid': v.id },
        h('div', { class: 'ver__t' }, h('b', null, v.label), h('small', { class: 'muted' }, ` ${when(v.at)}${v.auto ? ' · automatique' : ''}`)),
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn btn--sm', type: 'button', onclick: () => { selA = v.id; selB = 'current'; drawCompare(); compare.scrollIntoView({ block: 'nearest' }); } }, 'COMPARER AVEC L’ACTUEL'),
          h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => {
            if (!(await confirmBox({ title: 'RESTAURER CETTE VERSION', message: 'L’état actuel est d’abord conservé comme nouvelle version : rien n’est perdu. Les prises et photos ne sont pas touchées.', confirmLabel: 'RESTAURER' }))) return;
            await flush(); await V.restoreVersion(store, id, v.id); toast('Version restaurée. L’état précédent est conservé dans la liste.'); refresh();
          } }, 'RESTAURER'),
          h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { const t = await promptBox({ title: 'RENOMMER LA VERSION', label: 'NOM', value: v.label, confirmLabel: 'RENOMMER' }); if (t) { await V.renameVersion(store, id, v.id, t); draw(); } } }, 'RENOMMER'),
          h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { if (!(await confirmBox({ title: 'SUPPRIMER LA VERSION', message: 'Cette version sera définitivement supprimée de la liste.', confirmLabel: 'SUPPRIMER', danger: true }))) return; await V.deleteVersion(store, id, v.id); draw(); } }, 'SUPPRIMER'))));
    }
    drawCompare(vs);
  }

  async function drawCompare(vsIn) {
    const vs = vsIn || await V.listVersions(store, id);
    compare.replaceChildren();
    if (!vs.length) return;
    const opts = [['current', 'ACTUEL'], ...vs.map((v) => [v.id, `${v.label} · ${when(v.at)}`])];
    if (!selA || !opts.some(([k]) => k === selA)) selA = vs[0].id;
    if (!selB || !opts.some(([k]) => k === selB)) selB = 'current';
    const sa = selectEl(opts, selA, { 'aria-label': 'Version A', onchange: (e) => { selA = e.target.value; drawCompare(); } });
    const sb = selectEl(opts, selB, { 'aria-label': 'Version B', onchange: (e) => { selB = e.target.value; drawCompare(); } });
    const get = async (k) => (k === 'current' ? V.currentAsVersion(store, id) : vs.find((v) => v.id === k));
    const A = await get(selA), B = await get(selB);
    const ta = await tabOf(A), tb = await tabOf(B);
    const head = h('div', { class: 'form-grid', style: { '--cols': 2 } }, h('div', null, h('div', { class: 'label' }, 'A'), sa), h('div', null, h('div', { class: 'label' }, 'B'), sb));
    const parts = [head];
    if (store === 'songs') {
      const d = diffSongs(A.state.fields, B.state.fields, titles);
      parts.push(h('div', { class: 'stack' },
        d.identical && !d.fields.length ? h('p', { class: 'note' }, 'Structure identique.') : '',
        ...d.fields.map((f) => h('p', null, h('b', null, f.label + ' : '), `${f.a || '—'} → ${f.b || '—'}`)),
        ...d.removed.map((x) => h('p', { class: 'diff diff--rem' }, '− ' + x)), ...d.added.map((x) => h('p', { class: 'diff diff--add' }, '+ ' + x))));
    } else {
      const fd = diffFields(A.state.fields, B.state.fields, RIFF_FIELDS);
      parts.push(fd.length ? h('table', { class: 'data' }, h('thead', null, h('tr', null, ['Champ', 'A', 'B'].map((t) => h('th', null, t)))), h('tbody', null, fd.map((f) => h('tr', null, h('td', null, f.label), h('td', null, f.a || '—'), h('td', null, f.b || '—'))))) : h('p', { class: 'note' }, 'Paramètres identiques.'));
    }
    const dt = diffTabs(ta, tb);
    if (dt.missing) parts.push(h('p', { class: 'muted' }, 'Une des deux versions n’a pas de tablature : seule la comparaison des paramètres est possible.'));
    else {
      const s = dt.summary;
      parts.push(h('p', null, dt.identical ? h('b', null, 'Tablatures identiques.') : h('span', null, h('b', null, `${s.changed + s.added + s.removed} mesure(s) modifiée(s)`), ` — notes : +${s.notesAdded} −${s.notesRemoved} ~${s.notesChanged}${dt.tuning ? ' · accordage différent' : ''}${dt.tempo ? ' · tempo différent' : ''}`)),
        h('div', { class: 'diffbars', role: 'img', 'aria-label': 'Mesures modifiées' }, dt.measures.map((m) => h('span', { class: `dbar dbar--${m.status}`, title: `Mesure ${m.i + 1} : ${m.status === 'same' ? 'identique' : m.status === 'added' ? 'ajoutée' : m.status === 'removed' ? 'supprimée' : `+${m.added} −${m.removed} ~${m.changed}${m.meta ? ' (méta)' : ''}`}` }, String(m.i + 1)))));
      parts.push(h('details', { class: 'drawer' }, h('summary', null, 'VOIR LES DEUX TABLATURES'), h('div', { class: 'form-grid', style: { '--cols': 2 } },
        h('pre', { class: 'tabbox', style: { overflowX: 'auto', margin: 0 } }, toText(ta, { width: 60, header: false })), h('pre', { class: 'tabbox', style: { overflowX: 'auto', margin: 0 } }, toText(tb, { width: 60, header: false })))));
    }
    parts.push(h('div', { class: 'btn-row' },
      h('button', { class: 'btn', type: 'button', disabled: !ta, onclick: () => ta && playTab(ta) }, '▶ ÉCOUTER A'), h('button', { class: 'btn', type: 'button', disabled: !tb, onclick: () => tb && playTab(tb) }, '▶ ÉCOUTER B'),
      h('button', { class: 'btn', type: 'button', onclick: stopSynth }, '■ STOP'),
      selA !== 'current' ? h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { if (!(await confirmBox({ title: 'RESTAURER A', message: 'L’état actuel est conservé comme nouvelle version.', confirmLabel: 'RESTAURER' }))) return; await flush(); await V.restoreVersion(store, id, selA); toast('Version restaurée.'); refresh(); } }, 'RESTAURER A') : ''));
    compare.append(...parts);
  }

  const node = h('div', { class: 'stack', style: { gap: '16px' } },
    h('div', { class: 'btn-row' }, label, h('button', { class: 'btn btn--solid', type: 'button', onclick: async () => { await flush(); await V.saveVersion(store, id, label.value.trim()); label.value = ''; toast('Version enregistrée.'); draw(); } }, 'ENREGISTRER UNE VERSION')),
    list, compare);
  draw();
  return { node, refresh: draw };
}
