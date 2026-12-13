// MusicXML (score-partwise 3.1, partie de guitare en clef TAB) : export ET import, sans dépendance (mini-analyseur XML inclus).
// Interopérabilité : Guitar Pro 7/8, TuxGuitar, MuseScore, Logic Pro (partition) lisent/écrivent MusicXML ; les formats propriétaires
// .gp3/.gp4/.gp5/.gpx/.gp ne sont PAS lus par BUBU LARSEN (voir docs/GUITAR-PRO.md).
import { TPQ, BASES, describeDur, splitDur, createTab, normalizeTab, measureCapacity, emptyMeasure, mid, midiNote, STANDARD, effectiveTimeSig, VALID_DURS, restBeat, notePitch, tuningLabel, frettedPitch } from './model.js';

const STEP_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const PC_STEP = [['C', 0], ['C', 1], ['D', 0], ['D', 1], ['E', 0], ['F', 0], ['F', 1], ['G', 0], ['G', 1], ['A', 0], ['A', 1], ['B', 0]];
const TYPE = { w: 'whole', h: 'half', q: 'quarter', e: 'eighth', s: '16th', t: '32nd' };
const TYPE_BASE = Object.fromEntries(Object.entries(TYPE).map(([k, v]) => [v, k]));
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const pitchXml = (midi) => { const [step, alter] = PC_STEP[((midi % 12) + 12) % 12]; return `<pitch><step>${step}</step>${alter ? `<alter>${alter}</alter>` : ''}<octave>${Math.floor(midi / 12) - 1}</octave></pitch>`; };

/** → { xml, warnings } */
export function toMusicXML(tab, { author = '' } = {}) {
  const warnings = new Set();
  const nS = tab.tuning.length;
  const out = [];
  const w = (s) => out.push(s);
  w('<?xml version="1.0" encoding="UTF-8"?>');
  w('<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">');
  w('<score-partwise version="3.1">');
  w(`<work><work-title>${esc(tab.title || 'Tablature')}</work-title></work>`);
  w(`<identification>${author ? `<creator type="composer">${esc(author)}</creator>` : ''}<encoding><software>BUBU LARSEN (Studio TRC)</software><encoding-date>${new Date().toISOString().slice(0, 10)}</encoding-date></encoding></identification>`);
  w('<part-list><score-part id="P1"><part-name>Guitar</part-name></score-part></part-list>');
  w('<part id="P1">');
  let lastSig = '', lastTempo = null;
  const sections = tab.sections || [];
  tab.measures.forEach((m, mi) => {
    w(`<measure number="${mi + 1}">`);
    const ts = effectiveTimeSig(tab, mi);
    if (mi === 0) {
      w(`<attributes><divisions>${TPQ}</divisions><key><fifths>0</fifths></key><time><beats>${ts[0]}</beats><beat-type>${ts[1]}</beat-type></time>`);
      w(`<clef><sign>TAB</sign><line>${Math.ceil(nS / 2) + 1}</line></clef>`);
      w(`<staff-details><staff-lines>${nS}</staff-lines>${tab.tuning.map((t, i) => `<staff-tuning line="${i + 1}"><tuning-step>${PC_STEP[t % 12][0]}</tuning-step>${PC_STEP[t % 12][1] ? `<tuning-alter>1</tuning-alter>` : ''}<tuning-octave>${Math.floor(t / 12) - 1}</tuning-octave></staff-tuning>`).join('')}${tab.capo ? `<capo>${tab.capo}</capo>` : ''}</staff-details></attributes>`);
      lastSig = ts.join('/');
    } else if (ts.join('/') !== lastSig) {
      w(`<attributes><time><beats>${ts[0]}</beats><beat-type>${ts[1]}</beat-type></time></attributes>`); lastSig = ts.join('/');
    }
    const tempo = m.tempo || (mi === 0 ? tab.tempo : null);
    if (tempo && tempo !== lastTempo) { w(`<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${tempo}</per-minute></metronome></direction-type><sound tempo="${tempo}"/></direction>`); lastTempo = tempo; }
    const name = m.marker || sections.find((s) => s.from === mi)?.name;
    if (name) w(`<direction placement="above"><direction-type><rehearsal>${esc(name)}</rehearsal></direction-type></direction>`);
    if (m.repeatStart) w('<barline location="left"><bar-style>heavy-light</bar-style><repeat direction="forward"/></barline>');
    if (m.ending) w(`<barline location="left"><ending number="${m.ending}" type="start"/></barline>`);
    m.beats.forEach((b, bi) => {
      const d = describeDur(b.dur);
      if (!d) { warnings.add('Durées non représentables en MusicXML : approximées.'); }
      const typeXml = d ? `<type>${TYPE[d.base]}</type>${'<dot/>'.repeat(d.dots)}${d.tuplet ? '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>' : ''}` : '';
      const dirs = [];
      if (b.text || b.chord) dirs.push(`<direction placement="above"><direction-type><words>${esc(b.chord || b.text)}</words></direction-type></direction>`);
      if (dirs.length) w(dirs.join(''));
      if (b.rest || !b.notes.length) { w(`<note><rest/><duration>${b.dur}</duration>${typeXml}</note>`); return; }
      b.notes.slice().sort((x, y) => y.s - x.s).forEach((n, k) => { // du plus aigu au plus grave (ligne 1 = corde la plus aiguë)
        const fretted = frettedPitch(tab, n);
        const tech = [], notat = [], orn = [];
        let notehead = '';
        if (n.harm) { tech.push(`<harmonic>${n.harm === 'nat' ? '<natural/>' : '<artificial/>'}</harmonic>`); }
        if (n.link === 'h') { tech.push('<hammer-on type="start" number="1">H</hammer-on>'); }
        if (n.link === 'p') { tech.push('<pull-off type="start" number="1">P</pull-off>'); }
        if (n.bend) { tech.push(`<bend><bend-alter>${n.bend.to}</bend-alter>${n.bend.release != null ? '<release/>' : ''}</bend>`); }
        if (n.tap) tech.push('<tap>T</tap>');
        if (n.pm) tech.push('<other-technical>P.M.</other-technical>');
        if (n.mute) notehead = '<notehead>x</notehead>';
        if (n.ghost) notehead = '<notehead parentheses="yes">normal</notehead>';
        if (n.slide === 'to') notat.push('<slide type="start" number="1" line-type="solid"/>');
        if (n.slide === 'in') warnings.add('Glissé d’entrée : approximé.');
        if (n.vib) orn.push('<wavy-line type="start"/>');
        if (n.trem) orn.push('<tremolo type="single">3</tremolo>');
        if (n.tie) notat.push('<tied type="stop"/>');
        if (b.barre) tech.push('<other-technical>barre</other-technical>');
        const techXml = `<technical><string>${nS - n.s}</string><fret>${n.f}</fret>${tech.join('')}</technical>`;
        w(`<note>${k ? '<chord/>' : ''}${pitchXml(fretted)}<duration>${b.dur}</duration>${n.tie ? '<tie type="stop"/>' : ''}${typeXml}${notehead}<notations>${notat.join('')}${orn.length ? `<ornaments>${orn.join('')}</ornaments>` : ''}${techXml}</notations></note>`);
      });
    });
    if (m.ending && !m.repeatEnd) w(`<barline location="right"><ending number="${m.ending}" type="stop"/></barline>`);
    if (m.repeatEnd >= 2) w(`<barline location="right"><bar-style>light-heavy</bar-style>${m.ending ? `<ending number="${m.ending}" type="${m.ending === 1 ? 'stop' : 'discontinue'}"/>` : ''}<repeat direction="backward" times="${m.repeatEnd}"/></barline>`);
    w('</measure>');
  });
  w('</part></score-partwise>');
  if (tab.measures.some((m) => m.beats.some((b) => b.notes.some((n) => n.tie)))) warnings.add('Liaisons : la note de départ n’est pas liée explicitement (seule la note d’arrivée l’est).');
  return { xml: out.join('\n'), warnings: [...warnings] };
}

// ---------- mini analyseur XML ----------
export function parseXml(src) {
  src = src.replace(/^﻿/, '').replace(/<\?[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<!DOCTYPE[^>[]*(\[[\s\S]*?\])?[^>]*>/gi, '');
  const root = { name: '#root', attrs: {}, kids: [], text: '' };
  const stack = [root];
  const re = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  const unesc = (t) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&');
  while ((m = re.exec(src))) {
    if (m[5] != null) { stack[stack.length - 1].text += unesc(m[5]); continue; }
    const [, close, name, attrSrc, self] = m;
    if (close) {
      if (stack.length < 2 || stack[stack.length - 1].name !== name) throw new Error(`XML mal formé : balise </${name}> inattendue`);
      stack.pop(); continue;
    }
    const attrs = {};
    for (const a of attrSrc.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = unesc(a[2] ?? a[3]);
    const el = { name, attrs, kids: [], text: '' };
    stack[stack.length - 1].kids.push(el);
    if (!self) stack.push(el);
  }
  if (stack.length !== 1) throw new Error('XML mal formé : balise non fermée');
  return root.kids[0];
}
const kid = (el, name) => el?.kids.find((k) => k.name === name);
const kids = (el, name) => (el ? el.kids.filter((k) => k.name === name) : []);
const txt = (el, name) => kid(el, name)?.text.trim();
const num = (el, name, d = null) => { const t = txt(el, name); return t == null || t === '' || Number.isNaN(Number(t)) ? d : Number(t); };

/**
 * MusicXML → Tab. Lit la première partie. Si les cordes/cases sont indiquées (<technical>), elles sont reprises telles quelles ;
 * sinon (partition classique) elles sont choisies par heuristique (position la plus proche) et signalées dans warnings.
 */
export function fromMusicXML(xmlText, { title } = {}) {
  const warnings = new Set();
  const root = parseXml(xmlText);
  if (!root || root.name !== 'score-partwise') throw new Error(root?.name === 'score-timewise' ? 'MusicXML « timewise » non pris en charge (utilise « partwise »).' : 'Ce fichier n’est pas un MusicXML (score-partwise).');
  const parts = kids(root, 'part');
  if (!parts.length) throw new Error('Aucune partie dans ce MusicXML.');
  // choisit la première partie qui a une portée TAB, sinon la première
  const part = parts.find((p) => p.kids.some((m) => kids(m, 'attributes').some((a) => kids(a, 'clef').some((c) => txt(c, 'sign') === 'TAB')))) || parts[0];
  if (parts.length > 1) warnings.add(`${parts.length} parties dans le fichier : seule « ${(parts.indexOf(part) + 1)} » est importée.`);
  // accordage
  let tuning = null, capo = 0, divisions = 1, tempo = null, timeSig = [4, 4], sawTab = false;
  const measuresXml = kids(part, 'measure');
  for (const m of measuresXml) {
    for (const a of kids(m, 'attributes')) {
      const sd = kid(a, 'staff-details');
      if (sd && !tuning) {
        const lines = kids(sd, 'staff-tuning').map((t) => ({ line: Number(t.attrs.line), midi: 12 * (num(t, 'tuning-octave', 3) + 1) + STEP_PC[txt(t, 'tuning-step') || 'E'] + num(t, 'tuning-alter', 0) })).sort((x, y) => x.line - y.line);
        if (lines.length >= 4) tuning = lines.map((l) => l.midi);
        capo = num(sd, 'capo', 0) || 0;
      }
      if (kids(a, 'clef').some((c) => txt(c, 'sign') === 'TAB')) sawTab = true;
    }
  }
  if (!tuning) { tuning = [...STANDARD[6]]; warnings.add(sawTab ? 'Accordage absent : E standard supposé.' : 'Partition sans tablature : cordes et cases déduites des hauteurs (E standard supposé).'); }
  if (tuning.length > 8) throw new Error(`${tuning.length} cordes : l’éditeur gère 4 à 8 cordes.`);
  const tab = createTab({ title: title || txt(kid(root, 'work'), 'work-title') || txt(root, 'movement-title') || 'Import MusicXML', tuning, capo, measures: 0 });
  const nS = tuning.length;
  const tieOpen = new Map(); // string → vrai si la note précédente est liée en avant
  let lastPos = Math.floor(nS / 2), pending = new Map();
  let curSig = [4, 4];
  measuresXml.forEach((mx, mi) => {
    for (const a of kids(mx, 'attributes')) {
      if (kid(a, 'divisions')) divisions = num(a, 'divisions', divisions) || 1;
      const t = kid(a, 'time');
      if (t) curSig = [num(t, 'beats', 4), num(t, 'beat-type', 4)];
    }
    for (const d of kids(mx, 'direction')) {
      const snd = kid(d, 'sound');
      if (snd?.attrs.tempo && tempo == null) tempo = Math.round(Number(snd.attrs.tempo));
      else if (snd?.attrs.tempo && mi > 0) { tab.__tempos ||= {}; tab.__tempos[mi] = Math.round(Number(snd.attrs.tempo)); }
    }
    if (mi === 0) { tab.timeSig = [...curSig]; timeSig = [...curSig]; }
    const m = { id: mid(), beats: [] };
    if (curSig.join('/') !== timeSig.join('/')) { m.timeSig = [...curSig]; timeSig = [...curSig]; }
    // onsets : tick → { dur, notes[] } (toutes voix confondues)
    const toTicks = (d) => Math.round((d * TPQ) / divisions);
    const onsets = new Map();
    let cursor = 0, lastOnset = 0;
    for (const e of mx.kids) {
      if (e.name === 'backup') { cursor -= toTicks(num(e, 'duration', 0)); continue; }
      if (e.name === 'forward') { cursor += toTicks(num(e, 'duration', 0)); continue; }
      if (e.name === 'direction') { const rh = kid(kid(e, 'direction-type'), 'rehearsal'); if (rh) m.marker = rh.text.trim(); continue; }
      if (e.name === 'barline') {
        const rep = kid(e, 'repeat'), end = kid(e, 'ending');
        if (rep?.attrs.direction === 'forward') m.repeatStart = true;
        if (rep?.attrs.direction === 'backward') m.repeatEnd = Math.max(2, Number(rep.attrs.times) || 2);
        if (end && end.attrs.type === 'start') m.ending = Number(String(end.attrs.number).split(/[,\s]/)[0]) || 1;
        continue;
      }
      if (e.name !== 'note') continue;
      const isChord = !!kid(e, 'chord'), isGrace = !!kid(e, 'grace');
      if (isGrace) { warnings.add('Notes d’ornement (grace notes) ignorées.'); continue; }
      const dur = toTicks(num(e, 'duration', 0));
      const at = isChord ? lastOnset : cursor;
      if (!isChord) { lastOnset = cursor; cursor += dur; }
      if (kid(e, 'rest')) { if (!onsets.has(at)) onsets.set(at, { dur, notes: [], rest: true }); continue; }
      const on = onsets.get(at) && !onsets.get(at).rest ? onsets.get(at) : { dur, notes: [] };
      onsets.set(at, on);
      on.dur = Math.max(on.dur, dur);
      const notat = kids(e, 'notations');
      const tech = notat.flatMap((n) => kids(n, 'technical'));
      const orn = notat.flatMap((n) => kids(n, 'ornaments'));
      const strXml = tech.map((t) => kid(t, 'string')).find(Boolean), fretXml = tech.map((t) => kid(t, 'fret')).find(Boolean);
      const p = kid(e, 'pitch');
      const pitch = p ? 12 * (num(p, 'octave', 4) + 1) + STEP_PC[txt(p, 'step') || 'C'] + (num(p, 'alter', 0) || 0) : null;
      let s, f;
      if (strXml && fretXml) { s = nS - Number(strXml.text); f = Number(fretXml.text); }
      else if (pitch != null) {
        // heuristique : case la plus basse possible, la plus proche de la dernière position
        let best = null;
        for (let k = 0; k < nS; k++) { const ff = pitch - tuning[k] - capo; if (ff >= 0 && ff <= 24) { const sc = ff * 1.0 + Math.abs(k - lastPos) * 2.5; if (!best || sc < best.sc) best = { s: k, f: ff, sc }; } }
        if (!best) { warnings.add('Notes hors de la tessiture de l’accordage : ignorées.'); continue; }
        s = best.s; f = best.f; lastPos = s;
        warnings.add('Cordes/cases déduites automatiquement pour les notes sans tablature : à vérifier.');
      } else continue;
      if (s < 0 || s >= nS || f < 0 || f > 24) { warnings.add('Notes hors manche ignorées.'); continue; }
      const note = { s, f };
      for (const t of tech) {
        for (const x of t.kids) {
          if (x.name === 'hammer-on' && x.attrs.type === 'start') note.link = 'h';
          else if (x.name === 'pull-off' && x.attrs.type === 'start') note.link = 'p';
          else if (x.name === 'bend') { note.bend = { to: Math.round(num(x, 'bend-alter', 2) * 2) / 2 }; if (kid(x, 'release')) note.bend.release = 0; }
          else if (x.name === 'tap') note.tap = true;
          else if (x.name === 'harmonic') note.harm = kid(x, 'artificial') ? 'art' : 'nat';
          else if (x.name === 'other-technical') { const v = x.text.trim().toLowerCase(); if (/p\.?m|palm/.test(v)) note.pm = true; if (/barre/.test(v)) on.barre = true; }
        }
      }
      for (const n of notat) for (const x of n.kids) if (x.name === 'slide' && x.attrs.type === 'start') note.slide = 'to';
      for (const o of orn) for (const x of o.kids) { if (x.name === 'wavy-line' && x.attrs.type === 'start') note.vib = true; if (x.name === 'tremolo') note.trem = true; }
      const nh = kid(e, 'notehead');
      if (nh) { if (nh.text.trim() === 'x') note.mute = true; else if (nh.attrs.parentheses === 'yes') note.ghost = true; }
      if (kids(e, 'tie').some((t) => t.attrs.type === 'stop') || notat.some((n) => kids(n, 'tied').some((t) => t.attrs.type === 'stop'))) note.tie = true;
      on.notes = on.notes.filter((x) => x.s !== s); on.notes.push(note);
      if (kid(e, 'time-modification')) on.tuplet = true;
    }
    // onsets → beats : chaque attaque dure jusqu'à la suivante (au plus sa durée écrite), trous = silences
    const capacity = curSig[0] * (192 / curSig[1]);
    const times = [...onsets.keys()].sort((a, b) => a - b).filter((t) => t >= 0 && t < capacity);
    let pos = 0;
    const pushRest = (len) => { for (const d of splitDur(len)) m.beats.push(restBeat(d)); };
    for (let i = 0; i < times.length; i++) {
      const t = times[i], o = onsets.get(t);
      if (t > pos) pushRest(t - pos);
      if (t < pos) continue; // chevauchement de voix : on garde la première
      const next = times[i + 1] ?? capacity;
      let dur = Math.min(o.dur || next - t, next - t, capacity - t);
      if (!VALID_DURS.includes(dur)) { const parts = splitDur(dur); dur = parts[0] || 6; if (!o.rest) warnings.add('Durées irrégulières arrondies.'); }
      if (o.rest || !o.notes.length) m.beats.push(restBeat(dur));
      else { const beat = { dur, notes: o.notes.sort((a, b) => a.s - b.s) }; if (o.barre) beat.barre = { fret: Math.min(...o.notes.map((n) => n.f)), from: 0, to: nS - 1 }; m.beats.push(beat); }
      pos = t + dur;
    }
    if (pos < capacity) pushRest(capacity - pos);
    tab.measures.push(m);
  });
  if (!tab.measures.length) throw new Error('Aucune mesure dans ce MusicXML.');
  tab.tempo = tempo || 120;
  for (const [mi, tp] of Object.entries(tab.__tempos || {})) if (tp !== tab.tempo) tab.measures[Number(mi)].tempo = tp;
  delete tab.__tempos;
  // marqueurs → sections
  const marks = tab.measures.map((m, i) => ({ i, name: m.marker })).filter((x) => x.name);
  marks.forEach((x, k) => { tab.sections.push({ id: 's' + mid(), name: x.name, from: x.i, to: (marks[k + 1]?.i ?? tab.measures.length) - 1 }); delete tab.measures[x.i].marker; });
  normalizeTab(tab);
  return { tab, warnings: [...warnings] };
}

/** .mxl (zip) ou XML : renvoie le texte XML. */
export async function xmlFromFile(bytes, unzip) {
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (!isZip) return new TextDecoder().decode(bytes);
  const entries = await unzip(bytes);
  const container = entries.find((e) => e.name === 'META-INF/container.xml');
  let path = null;
  if (container) { const rf = parseXml(new TextDecoder().decode(container.bytes)); const stack = [rf]; while (stack.length) { const e = stack.pop(); if (e.name === 'rootfile' && e.attrs['full-path']) { path = e.attrs['full-path']; break; } stack.push(...e.kids); } }
  const hit = entries.find((e) => e.name === path) || entries.find((e) => /\.(xml|musicxml)$/i.test(e.name) && !e.name.startsWith('META-INF'));
  if (!hit) throw new Error('Archive MusicXML sans partition.');
  return new TextDecoder().decode(hit.bytes);
}
export { midiNote, notePitch, tuningLabel, emptyMeasure, BASES, TYPE_BASE };
