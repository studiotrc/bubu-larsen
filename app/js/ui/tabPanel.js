// Panneau TABLATURE d'une fiche riff : crée / ouvre la tablature liée (store `tabs`), enregistre automatiquement,
// convertit l'ancien texte libre. La tablature est un enregistrement à part, relié au riff par riff.tabId.
import { h } from '../lib/dom.js';
import * as db from '../lib/db.js';
import * as T from '../tab/model.js';
import { fromAscii } from '../tab/ascii.js';
import { tabEditor } from './tabEditor.js';
import { autosaver } from './autosave.js';
import { toast, confirmBox } from './common.js';
import { tuningMidis, tuningById } from '../audio/theory.js';

/** opts : { riffId, getRiff() → fiche riff courante (titre, accordage, tempo), getLegacyText() } */
export async function tabPanel({ riffId, getRiff, getLegacyText = () => '' }) {
  const riff = await db.get('riffs', riffId);
  let rec = riff?.tabId ? await db.get('tabs', riff.tabId) : null;
  if (rec?.deletedAt) rec = null;
  const host = h('div', { class: 'stack tabpanel' });
  let editor = null, save = null;

  function mount() {
    host.replaceChildren();
    editor?.destroy(); save?.dispose(); editor = save = null;
    if (!rec) return mountEmpty();
    save = autosaver('tabs', rec.id, () => { const t = editor.getTab(); return { data: t, title: t.title }; }, { delay: 500 });
    editor = tabEditor({ tab: rec.data, fileBase: getRiff().title || 'riff', onChange: () => save.touch() });
    host.append(
      h('div', { class: 'btn-row tabpanel__head' }, save.status),
      editor.node,
      h('div', { class: 'btn-row tabpanel__foot' }, h('button', { class: 'btn btn--sm', type: 'button', onclick: removeTab }, 'SUPPRIMER LA TABLATURE')));
  }
  function mountEmpty() {
    const strings = h('select', { 'aria-label': 'Nombre de cordes' }, [4, 5, 6, 7, 8].map((n) => h('option', { value: n, selected: n === 6 }, `${n} CORDES`)));
    const legacy = getLegacyText().trim();
    host.append(h('div', { class: 'empty empty--inline' },
      h('b', null, 'AUCUNE TABLATURE ÉDITABLE'),
      h('p', null, 'Écris le riff case par case, au clavier ou sur le manche, puis écoute-le. Exports TXT, MIDI, MusicXML, PDF.'),
      h('div', { class: 'btn-row' }, strings,
        h('button', { class: 'btn btn--solid', type: 'button', onclick: () => createFrom(newTab(Number(strings.value))) }, 'NOUVELLE TABLATURE'),
        legacy ? h('button', { class: 'btn', type: 'button', onclick: convertLegacy }, 'CONVERTIR LE TEXTE EXISTANT') : null)));
  }
  function newTab(n) {
    const r = getRiff();
    const midis = n === 6 ? tuningMidis(r.tuning || 'standard') : [...T.STANDARD[n]];
    return T.createTab({ title: r.title || '', tuning: midis, tuningName: n === 6 ? tuningById(r.tuning || 'standard').label : '', tempo: r.bpm || 120, measures: 4 });
  }
  async function createFrom(tab, warnings = []) {
    rec = await db.save('tabs', { riffId, title: tab.title, data: tab });
    await db.patch('riffs', riffId, { tabId: rec.id });
    mount();
    if (warnings.length) toast(`Texte converti. À vérifier : ${warnings.slice(0, 2).join(' ')}`, { ms: 8000 });
  }
  async function convertLegacy() {
    try {
      const r = getRiff();
      const { tab, warnings } = fromAscii(getLegacyText(), { tempo: r.bpm || 120, title: r.title || '' });
      await createFrom(tab, warnings);
    } catch (e) { toast(`Conversion impossible : ${e.message}`, { error: true }); }
  }
  async function removeTab() {
    if (!(await confirmBox({ title: 'SUPPRIMER LA TABLATURE', message: 'La tablature ira dans la corbeille (restaurable depuis DONNÉES). Le riff est conservé.', confirmLabel: 'SUPPRIMER' }))) return;
    const gone = rec;
    await save.flush();
    await db.trash('tabs', gone.id);
    rec = null; mount();
    toast('Tablature placée dans la corbeille.', { action: { label: 'ANNULER', run: async () => { await db.untrash('tabs', gone.id); rec = await db.get('tabs', gone.id); mount(); } } });
  }
  mount();
  return { node: host, flush: () => save?.flush(), dispose: () => { editor?.destroy(); save?.dispose(); } };
}
