// Import d'une tablature ASCII (celle qu'on colle depuis un site ou un vieux fichier texte, ou notre propre export TXT).
// Module PUR. Les colonnes donnent l'ordre des notes ; si une ligne de rythme est présente (w h q e s t, majuscule = silence)
// elle donne les durées, sinon elles sont déduites de l'espacement. Tout ce qui est déduit est signalé dans warnings.
import { createTab, normalizeTab, splitDur, restBeat, VALID_DURS, STANDARD, mid } from './model.js';

const NAT = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const pcOfLabel = (l) => { const m = /^([A-Ga-g])([#b]?)$/.exec(l); return m ? (NAT[m[1].toUpperCase()] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12 : null; };
const TABLINE = /^\s*(?:[A-Ga-g][#b]?\s*)?[|:]?[-0-9a-zA-Z/\\~^()<>.|:*=]{3,}\s*$/;
const isTabLine = (l) => TABLINE.test(l) && /-/.test(l) && (/\|/.test(l) || /^\s*[A-Ga-g][#b]?\s*[-:]/.test(l)) && !/[·]/.test(l) && (l.match(/-/g) || []).length >= 3 && (l.match(/[0-9]/g) || []).length >= 0;
const RHYTHM = /^[\s|whqestWHQEST.3]+$/;
const BASE_TICKS = { w: 192, h: 96, q: 48, e: 24, s: 12, t: 6 };

function rhythmTicks(tok) {
  const m = /^([whqestWHQEST])(\.{0,2})(3?)$/.exec(tok);
  if (!m) return null;
  let t = BASE_TICKS[m[1].toLowerCase()];
  if (m[2].length === 1) t *= 1.5; else if (m[2].length === 2) t *= 1.75;
  if (m[3]) t = (t * 2) / 3;
  return { ticks: t, rest: m[1] === m[1].toUpperCase() };
}

const GRID_DURS = [12, 24, 36, 48, 72, 96, 144, 192].filter((d) => VALID_DURS.includes(d));
const nearestDur = (t) => GRID_DURS.reduce((best, d) => (Math.abs(d - t) < Math.abs(best - t) ? d : best), GRID_DURS[0]);

/** Analyse d'un « run » entre deux tirets : peut contenir plusieurs notes (ex. 5h7, 7b9r7, (5), <12>). */
function parseRun(run, col) {
  const notes = [];
  let i = 0;
  while (i < run.length) {
    let ghost = false, harm = false, mute = false, slideIn = false;
    if (run[i] === '/' && /[\d(<]/.test(run[i + 1] || '')) { slideIn = true; i++; }
    if (run[i] === '(') { ghost = true; i++; }
    if (run[i] === '<') { harm = true; i++; }
    let core = '';
    if (/[xX]/.test(run[i] || '') && !/\d/.test(run[i + 1] || '')) { mute = true; i++; }
    else { while (/\d/.test(run[i] || '')) core += run[i++]; }
    if (!core && !mute) { i++; continue; }
    const startCol = col + (i - core.length - (ghost ? 1 : 0) - (harm ? 1 : 0) - (slideIn ? 1 : 0));
    if (run[i] === '>') i++;
    if (run[i] === ')') i++;
    const n = { f: mute ? 0 : Number(core), col: startCol };
    if (mute) n.mute = true; if (ghost) n.ghost = true; if (harm) n.harm = 'nat'; if (slideIn) n.slide = 'in';
    // suffixes
    for (;;) {
      const c = run[i];
      if (c === 'h') { n.link = 'h'; i++; if (/\d/.test(run[i] || '')) break; continue; }
      if (c === 'p') { n.link = 'p'; i++; if (/\d/.test(run[i] || '')) break; continue; }
      if ((c === '/' || c === '\\') && /[\d(<]/.test(run[i + 1] || '')) { if (c === '/') n.slide = 'to'; else n.slide = 'to'; i++; break; }
      if (c === '~') { n.vib = true; i++; continue; }
      if (c === 'b' && /\d/.test(run[i + 1] || '')) { i++; let t = ''; while (/\d/.test(run[i] || '')) t += run[i++]; n.bendTo = Number(t); continue; }
      if (c === 'r' && /\d/.test(run[i + 1] || '')) { i++; let t = ''; while (/\d/.test(run[i] || '')) t += run[i++]; n.releaseTo = Number(t); continue; }
      if (c === 't' && run[i + 1] === 'r') { n.trem = true; i += 2; continue; }
      if (c === 'T') { n.tap = true; i++; continue; }
      if (c === 't') { n.tie = true; i++; continue; }
      if (c === '^') { n.slide = 'out-up'; i++; continue; }
      if (c === '/' && !/[\d(<]/.test(run[i + 1] || '')) { n.slide = 'to'; i++; continue; }
      if (c === '\\' && !/[\d(<]/.test(run[i + 1] || '')) { n.slide = 'out-down'; i++; continue; }
      break;
    }
    if (n.bendTo != null) { n.bend = { to: Math.max(1, n.bendTo - n.f) }; if (n.releaseTo != null) n.bend.release = n.releaseTo - n.f; delete n.bendTo; delete n.releaseTo; }
    notes.push(n);
  }
  return notes;
}

export function fromAscii(text, { tuning = null, tempo = 120, timeSig = [4, 4], title = 'Import texte' } = {}) {
  const warnings = new Set();
  const lines = String(text).replace(/\r/g, '').replace(/\t/g, '    ').split('\n');
  // groupes de lignes de tablature consécutives (4 à 8)
  const groups = [];
  for (let i = 0; i < lines.length;) {
    if (!isTabLine(lines[i])) { i++; continue; }
    let j = i; while (j < lines.length && isTabLine(lines[j])) j++;
    if (j - i >= 4 && j - i <= 8) groups.push({ start: i, end: j });
    else if (j - i > 8) { for (let k = i; k + 6 <= j; k += 6) groups.push({ start: k, end: k + 6 }); warnings.add('Bloc de plus de 8 lignes : découpé par groupes de 6 cordes.'); }
    i = j;
  }
  if (!groups.length) throw new Error('Aucune tablature reconnue (il faut 4 à 8 lignes de cordes avec des tirets et des barres |).');
  const nS = groups[0].end - groups[0].start;
  // accordage : d'après les étiquettes (e B G D A E) sinon standard
  let tune = tuning;
  if (!tune) {
    const labels = lines.slice(groups[0].start, groups[0].end).map((l) => /^\s*([A-Ga-g][#b]?)/.exec(l)?.[1] ?? null).reverse();
    const std = STANDARD[nS] || STANDARD[6];
    if (labels.every(Boolean)) {
      tune = labels.map((l, s) => { const pc = pcOfLabel(l); let m = std[s]; if (pc != null) { m = std[s] - ((std[s] - pc) % 12 + 12) % 12; if (std[s] - m > 6) m += 12; } return m; });
      const changed = tune.some((m, s) => m !== std[s]);
      if (changed) warnings.add('Accordage déduit des étiquettes de cordes (octaves supposées proches de l’accordage standard) : à vérifier.');
    } else { tune = [...std]; warnings.add('Pas d’étiquettes de cordes : accordage standard supposé.'); }
  }
  const tab = createTab({ title, tuning: tune, tempo, timeSig, measures: 0 });
  const cap = timeSig[0] * (192 / timeSig[1]);
  let inferredRhythm = false, assumedSig = false;

  for (const g of groups) {
    const raw = lines.slice(g.start, g.end).map((l) => l.replace(/^\s*[A-Ga-g][#b]?(?=\s*[|:-])\s*/, (m) => ' '.repeat(m.length)));
    const width = Math.max(...raw.map((l) => l.length));
    const rows = raw.map((l) => l.padEnd(width, '-')); // du haut (aigu) vers le bas (grave)
    // colonnes de barres communes à toutes les lignes
    const bars = [];
    for (let c = 0; c < width; c++) if (rows.every((r) => r[c] === '|')) bars.push(c);
    if (!bars.length) { warnings.add('Aucune barre de mesure | trouvée dans un bloc : traité comme une seule mesure.'); bars.push(-1, width); }
    const bounds = [...new Set(bars)].sort((a, b) => a - b);
    // lignes d'annotation autour du groupe
    const above = lines.slice(Math.max(0, g.start - 3), g.start);
    const below = lines[g.end] != null && RHYTHM.test(lines[g.end]) && /[whqestWHQEST]/.test(lines[g.end]) ? lines[g.end].replace(/^.{0,2}/, (m) => m) : null;
    // les lignes brutes ont conservé leur étiquette : décalage de colonnes entre brute et nettoyée = 0 (étiquette remplacée par un espace)
    for (let k = 0; k + 1 < bounds.length; k++) {
      let c0 = bounds[k] + 1, c1 = bounds[k + 1]; // [c0, c1) contenu de la mesure
      if (c1 - c0 < 2) continue;
      const m = { id: mid(), beats: [] };
      const colonAfterStart = rows.every((r) => r[c0] === ':');
      const colonBeforeEnd = rows.every((r) => r[c1 - 1] === ':');
      if (colonAfterStart) { m.repeatStart = true; c0++; }
      if (colonBeforeEnd) {
        c1--; m.repeatEnd = 2;
        for (const a of above) { const re = /x(\d+)/g; let mm; while ((mm = re.exec(a))) if (mm.index >= bounds[k + 1] - 8 && mm.index <= bounds[k + 1] + 2) m.repeatEnd = Math.max(2, Number(mm[1])); }
      }
      for (const a of above) { const re = /\[([^\]]+)\]/g; let mm; while ((mm = re.exec(a))) if (mm.index >= bounds[k] && mm.index < bounds[k + 1]) m.marker = mm[1].trim().replace(/\s*\d\.$/, '').toLowerCase().replace(/(^|\s)\S/g, (x) => x.toUpperCase()); }
      for (const a of above) { const mm = /\b([12])\./.exec(a.slice(bounds[k], bounds[k + 1])); if (mm && /\[/.test(a)) m.ending = Number(mm[1]); }
      // notes : par corde (corde 0 = ligne du bas)
      const events = []; // { col, s, note }
      rows.forEach((r, ri) => {
        const s = nS - 1 - ri;
        const seg = r.slice(c0, c1);
        const re = /[^-\s|:]+/g; let mm;
        while ((mm = re.exec(seg))) for (const n of parseRun(mm[0], c0 + mm.index)) { const { col, ...note } = n; if (note.f > 24) { warnings.add('Case > 24 ignorée.'); continue; } events.push({ col, s, note: { s, ...note } }); }
      });
      events.sort((a, b) => a.col - b.col);
      for (const a of above) { const re = /P\.M\.-*/g; let mm; while ((mm = re.exec(a))) { const lo = mm.index, hi = mm.index + mm[0].length; for (const e of events) if (e.col >= lo - 1 && e.col < hi) e.note.pm = true; } }
      // regroupement en attaques (colonnes proches = accord)
      const hits = [];
      for (const e of events) {
        const last = hits[hits.length - 1];
        if (last && e.col - last.col <= 1 && !last.notes.some((n) => n.s === e.s)) last.notes.push(e.note);
        else hits.push({ col: e.col, notes: [e.note] });
      }
      const mwidth = c1 - c0;
      // durées
      let tokens = null;
      if (below) {
        tokens = [];
        const rr = /[whqestWHQEST][.3]*/g; let mm;
        while ((mm = rr.exec(below))) if (mm.index >= c0 - 1 && mm.index < c1) { const t = rhythmTicks(mm[0]); if (t) tokens.push({ col: mm.index, ...t }); }
        if (tokens.length === 0) tokens = null;
      }
      const beats = [];
      if (tokens) {
        for (const t of tokens) {
          const hit = hits.find((h) => Math.abs(h.col - t.col) <= 1);
          if (t.rest || !hit) beats.push(restBeat(t.ticks)); else beats.push({ dur: t.ticks, notes: hit.notes });
        }
        const unmatched = hits.filter((h) => !tokens.some((t) => Math.abs(h.col - t.col) <= 1)).length;
        if (unmatched) warnings.add('Des notes ne correspondent à aucun repère de rythme : ignorées ou à revérifier.');
      } else {
        inferredRhythm = true;
        const tpc = cap / mwidth; // ticks par caractère
        let pos = 0;
        hits.forEach((h, i) => {
          const start = Math.round(((h.col - c0) * tpc) / 6) * 6;
          if (start > pos) for (const d of splitDur(start - pos)) beats.push(restBeat(d));
          const nextStart = i + 1 < hits.length ? Math.round(((hits[i + 1].col - c0) * tpc) / 6) * 6 : cap;
          const dur = nearestDur(Math.max(12, Math.min(cap - start, nextStart - start)));
          beats.push({ dur, notes: h.notes });
          pos = start + dur;
        });
        if (!hits.length) for (const d of splitDur(cap)) beats.push(restBeat(d));
      }
      for (const b of beats) { if (b.notes) b.notes.sort((a, c) => a.s - c.s); }
      // tie : 't' sur la note = elle prolonge la précédente
      m.beats = beats;
      if (!beats.length) m.beats = splitDur(cap).map(restBeat);
      tab.measures.push(m);
    }
  }
  if (!tab.measures.length) throw new Error('Tablature reconnue mais sans mesure exploitable.');
  if (inferredRhythm) warnings.add('Pas de ligne de rythme : durées déduites de l’espacement des colonnes (à vérifier à l’écoute).');
  if (assumedSig) warnings.add('Signature rythmique supposée.');
  else warnings.add(`Signature rythmique supposée : ${timeSig.join('/')}.`);
  normalizeTab(tab);
  return { tab, warnings: [...warnings] };
}
