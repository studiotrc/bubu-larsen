// Fenêtre d'analyse d'une prise : niveaux, spectre, tempo et tonalité indicatifs.
import { h, fmtDb, fmtDur } from '../lib/dom.js';
import { deepAnalyze, confidenceLabel } from '../audio/analysis2.js';
import { selectEl } from './common.js';
import * as db from '../lib/db.js';
import { decodeToMono, analyze } from '../audio/analysis.js';
import { modal, toast } from './common.js';
import { NOTE_SHARP } from '../audio/theory.js';
import { thermalSpectrum } from './thermal.js';

const FR_KEY = (name) => name.replace(' majeur', ' majeur').replace(' mineur', ' mineur');

export function spectrumBars(sp, { height = 140 } = {}) {
  // rendu thermique avec aura (ui/thermal.js) ; les valeurs sont celles de l'analyse, inchangées
  const box = thermalSpectrum(sp.rel, { height, minDb: -60, maxDb: 0, gridDb: 12, label: 'Spectre moyen, 30 Hz à 16 kHz', decay: 0 });
  return h('div', null, box, h('div', { class: 'bars-labels' }, ['30 Hz', '100', '300', '1 k', '3 k', '10 k'].map((t) => h('span', null, t))));
}

export function chromaBars(ch) {
  const max = Math.max(...ch) || 1;
  return h('div', null,
    h('div', { class: 'bars', style: { height: '80px' }, role: 'img', 'aria-label': 'Chromagramme' }, ch.map((v) => h('i', { style: { height: `${Math.max(2, (v / max) * 100)}%` } }))),
    h('div', { class: 'bars-labels' }, NOTE_SHARP.map((n) => h('span', { style: { width: '8.3%', textAlign: 'center' } }, n))));
}

const fmtT = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
/** Lignes de l'analyse approfondie : chaque estimation est accompagnée de sa confiance ; rien n'est affiché comme certain. */
function deepRows(d, res) {
  const rows = [];
  const tv = d.tempoVariation;
  rows.push(h('dt', null, 'Variation du tempo'), h('dd', null, tv.spread == null ? tv.note : `${tv.min}–${tv.max} BPM (écart ${tv.spread} %)${tv.spread < 2 ? ' · stable, joué plutôt au clic' : tv.spread < 6 ? ' · légèrement vivant' : ' · tempo qui bouge nettement'} · confiance ${confidenceLabel(tv.confidence)}`));
  rows.push(h('dt', null, 'Chiffrage ~'), h('dd', null, d.timeSig.guess ? `${d.timeSig.guess} · confiance ${confidenceLabel(d.timeSig.confidence)} (indice : vérifie en comptant)` : `indéterminé (pistes : ${d.timeSig.candidates.map((c) => c.sig).join(', ') || '—'}) · confiance ${confidenceLabel(d.timeSig.confidence)}`));
  rows.push(h('dt', null, 'Notes dominantes'), h('dd', null, d.dominant.length ? d.dominant.map((n) => `${n.name} ${Math.round(n.share * 100)} %`).join(' · ') : '—'));
  const tu = d.tuning;
  rows.push(h('dt', null, 'Accordage ~'), h('dd', null, tu.cents == null ? 'non mesurable (signal trop court ou trop peu tonal)' : `${tu.cents > 0 ? '+' : ''}${tu.cents} cents par rapport à La = 440 Hz · ${tu.reliable ? 'plutôt fiable' : 'peu fiable (saturation / bruit / batterie)'} · confiance ${confidenceLabel(tu.confidence)}. Un accordage grave (Drop C…) n’apparaît pas ici : seul l’écart au diapason est mesuré.`));
  const named = d.chords.chords.filter((c) => c.name);
  rows.push(h('dt', null, 'Accords ~'), h('dd', null, named.length ? h('span', { class: 'chordtl' }, d.chords.chords.map((c) => h('span', { class: `chordtl__c${c.name ? '' : ' is-silence'}`, title: `${fmtT(c.t0)} – ${fmtT(c.t1)}` }, c.name || '·')), h('small', { class: 'muted' }, ` confiance ${confidenceLabel(d.chords.confidence)} · un accord par ~${d.chords.segmentSeconds.toFixed(1)} s, power chords privilégiés`)) : 'indéterminés'));
  return rows;
}

/** Panneau de correction manuelle : valeurs estimées modifiables, report au riff sur demande. */
function correctionPanel(res, onApply) {
  const k = res.key.key;
  const bpm = h('input', { type: 'number', min: 30, max: 300, step: 0.1, value: res.tempo.bpm ? Math.round(res.tempo.bpm) : '', 'aria-label': 'Tempo corrigé (BPM)' });
  const root = selectEl([['', '—'], ...NOTE_SHARP.map((n, i) => [String(i), n])], k ? String(k.tonic) : '', { 'aria-label': 'Tonique corrigée' });
  const mode = selectEl([['minor', 'mineur'], ['major', 'majeur']], k?.mode === 'major' ? 'major' : 'minor', { 'aria-label': 'Mode corrigé' });
  const names = (res.deep?.chords.chords || []).filter((c) => c.name).map((c) => c.name).filter((n, i, a) => i === 0 || n !== a[i - 1]);
  const chords = h('input', { type: 'text', value: names.slice(0, 16).join(' '), 'aria-label': 'Accords corrigés', placeholder: 'ex. A5 F5 C5 G5' });
  const apply = (what) => {
    const out = {};
    if (what.includes('t') && bpm.value) out.bpm = Math.max(30, Math.min(300, Math.round(Number(bpm.value))));
    if (what.includes('k') && root.value !== '') { out.keyRoot = Number(root.value); out.keyScale = mode.value; }
    if (what.includes('c') && chords.value.trim()) out.chords = chords.value.trim();
    if (!Object.keys(out).length) { toast('Rien à reporter : renseigne d’abord une valeur.', { error: true }); return; }
    onApply(out); toast('Reporté dans la fiche du riff.');
  };
  const half = h('button', { class: 'btn btn--sm', type: 'button', title: 'Diviser le tempo par 2', onclick: () => { bpm.value = Math.round(Number(bpm.value) / 2) || ''; } }, '÷ 2');
  const dbl = h('button', { class: 'btn btn--sm', type: 'button', title: 'Doubler le tempo', onclick: () => { bpm.value = Math.round(Number(bpm.value) * 2) || ''; } }, '× 2');
  return h('div', { class: 'stack corr' },
    h('div', { class: 'label' }, 'CORRECTION MANUELLE — ce que tu entends prime sur l’estimation'),
    h('div', { class: 'form-grid', style: { '--cols': 3 } },
      h('div', { class: 'field' }, h('label', null, 'TEMPO'), h('div', { class: 'row', style: { flexWrap: 'nowrap' } }, bpm, half, dbl)),
      h('div', { class: 'field' }, h('label', null, 'TONALITÉ'), h('div', { class: 'row', style: { flexWrap: 'nowrap' } }, root, mode)),
      h('div', { class: 'field' }, h('label', null, 'ACCORDS'), chords)),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn btn--sm', type: 'button', onclick: () => apply('t') }, 'REPORTER LE TEMPO'),
      h('button', { class: 'btn btn--sm', type: 'button', onclick: () => apply('k') }, 'REPORTER LA TONALITÉ'),
      h('button', { class: 'btn btn--sm', type: 'button', onclick: () => apply('c') }, 'REPORTER LES ACCORDS'),
      h('button', { class: 'btn btn--sm btn--solid', type: 'button', onclick: () => apply('tkc') }, 'TOUT REPORTER')));
}

/** Corps d'analyse réutilisable (aussi pour la comparaison A/B de RIFF LAB). */
export function analysisBody(res) {
  const L = res.levels;
  const warn = [];
  if (L.clips > 0) warn.push(`Écrêtage numérique : ${L.clips} échantillons à 0 dBFS. Baisse le gain d’entrée avant de réenregistrer.`);
  if (L.peakDb > -3 && L.clips === 0) warn.push('Niveau crête très proche de 0 dBFS : peu de marge.');
  if (L.peakDb < -24) warn.push('Niveau très bas : monte le gain d’entrée pour garder du rapport signal/bruit.');
  if (Math.abs(L.dc) > 0.01) warn.push('Décalage continu (DC) détecté : vérifie le câblage / l’interface.');
  const k = res.key.key;
  return h('div', { class: 'stack' },
    h('dl', { class: 'kv' },
      h('dt', null, 'Durée'), h('dd', null, fmtDur(res.seconds)),
      h('dt', null, 'Crête'), h('dd', null, fmtDb(L.peakDb)),
      h('dt', null, 'RMS'), h('dd', null, fmtDb(L.rmsDb)),
      h('dt', null, 'Facteur de crête'), h('dd', null, `${L.crestDb.toFixed(1)} dB`),
      h('dt', null, 'Centroïde'), h('dd', null, `${Math.round(res.spectrum.centroid)} Hz${res.spectrum.centroid < 800 ? ' · son sombre' : res.spectrum.centroid > 2500 ? ' · son clair/agressif' : ''}`),
      h('dt', null, 'Tempo ~'), h('dd', null, res.tempo.bpm ? `${res.tempo.bpm} BPM (${res.tempo.candidates.join(' / ')}) · confiance ${Math.round(res.tempo.confidence * 100)} %` : 'indéterminé'),
      h('dt', null, 'Tonalité ~'), h('dd', null, k ? `${FR_KEY(k.name)} · autres pistes : ${res.key.top.slice(1).map((t) => FR_KEY(t.name)).join(', ')}${res.deep ? ` · confiance ${confidenceLabel(res.deep.keyConfidence)}` : ''}` : 'indéterminée'),
      ...(res.deep ? deepRows(res.deep, res) : [])),
    warn.map((w) => h('p', { class: 'note' }, w)),
    h('div', null, h('div', { class: 'label', style: { marginBottom: '6px' } }, 'SPECTRE MOYEN'), spectrumBars(res.spectrum)),
    h('div', null, h('div', { class: 'label', style: { marginBottom: '6px' } }, 'CLASSES DE HAUTEUR'), chromaBars(res.key.chroma)),
    h('p', { class: 'muted', style: { fontSize: '15px' } }, 'Tempo et tonalité sont des estimations : une guitare saturée, accordée bas, avec des power chords, reste un cas difficile. Vérifie à l’oreille.'));
}

const cache = new Map();
export async function analyseBlob(blobId) {
  const rec = await db.getBlobRec(blobId);
  if (!rec?.blob) throw new Error('Fichier audio introuvable.');
  const key = `${blobId}:${rec.rev}`;
  if (cache.has(key)) return { rec, res: cache.get(key) };
  const { data, sampleRate } = await decodeToMono(rec.blob, { maxSeconds: 240 });
  const res = analyze(data, sampleRate);
  await new Promise((r) => setTimeout(r, 0)); // laisse l'interface respirer entre les deux passes
  res.deep = deepAnalyze(data, sampleRate, res);
  cache.set(key, res);
  return { rec, res };
}

export async function showAnalysis(blobId, { onApply = null } = {}) {
  const body = h('p', null, 'Analyse en cours…');
  const m = modal({ title: 'ANALYSE DE LA PRISE', body, actions: [{ id: 'ok', label: 'FERMER', primary: true }] });
  try {
    const { rec, res } = await analyseBlob(blobId);
    body.replaceWith(h('div', { class: 'stack' }, h('div', { class: 'ledger__title' }, rec.name || 'Prise'), analysisBody(res), onApply ? correctionPanel(res, onApply) : null));
  } catch (e) {
    body.textContent = `Analyse impossible : ${e.message}`;
    toast('Analyse impossible : format non décodable par ce navigateur.', { error: true });
  }
  return m;
}
