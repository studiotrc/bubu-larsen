// Exports PURS d'une tablature : texte (TAB ASCII lisible, avec ligne de rythme) et MIDI (Standard MIDI File, format 1).
// Chaque export renvoie aussi la liste de ce qu'il NE peut PAS conserver (warnings) : on ne ment jamais sur la fidélité.
import { TPQ, describeDur, noteNameOf, measureCapacity, effectiveTimeSig, midiNote, timeline } from './model.js';
import { noteEvents } from './events.js';

// ---------- TEXTE ----------
const DUR_LETTER = { w: 'w', h: 'h', q: 'q', e: 'e', s: 's', t: 't' };
export const TEXT_LEGEND = 'h marteau · p tiré · b bend (5b7 = de 5 vers 7) · r relâché · / glissé (^ en sortie) · ~ vibrato · x étouffée · (5) fantôme · <12> harmonique · t liaison · tr trémolo · T tapping · P.M. palm mute';
export const RHYTHM_LEGEND = 'Ligne du bas : w ronde · h blanche · q noire · e croche · s double · t triple · MAJUSCULE = silence · . pointée · 3 triolet';

function noteSymbol(n) {
  let core = String(n.f);
  if (n.mute) core = 'x';
  if (n.harm) core = `<${n.f}>`;
  if (n.ghost) core = `(${core})`;
  let sfx = '';
  if (n.bend) { sfx += `b${n.f + n.bend.to}`; if (n.bend.release != null) sfx += `r${n.f + n.bend.release}`; }
  if (n.link === 'h') sfx += 'h'; else if (n.link === 'p') sfx += 'p';
  if (n.slide === 'to') sfx += '/'; else if (n.slide === 'in') core = '/' + core; else if (n.slide === 'out-up') sfx += '^'; else if (n.slide === 'out-down') sfx += '\\';
  if (n.vib) sfx += '~';
  if (n.trem) sfx += 'tr';
  if (n.tap) sfx += 'T';
  if (n.tie) sfx += 't';
  return core + sfx;
}
export const rhythmSymbol = (b) => {
  const d = describeDur(b.dur);
  if (!d) return '?';
  const l = DUR_LETTER[d.base];
  return (b.rest ? l.toUpperCase() : l) + '.'.repeat(d.dots) + (d.tuplet ? '3' : '');
};

/** Tablature ASCII. opts: { width = 78, rhythm = true, header = true } */
export function toText(tab, { width = 78, rhythm = true, header = true } = {}) {
  const nS = tab.tuning.length;
  const labels = [...tab.tuning].map((m) => noteNameOf(m + (tab.capo || 0)).padEnd(2)).reverse(); // ligne du haut = corde la plus aiguë
  const lines = [];
  if (header) {
    lines.push(tab.title || 'TABLATURE');
    lines.push(`Accordage : ${[...tab.tuning].map((m) => midiNote(m)).join(' ')} (grave → aigu)${tab.capo ? ` · capo ${tab.capo}` : ''} · ♩=${tab.tempo} · ${tab.timeSig.join('/')}`.replace('♩', 'noire'));
    lines.push(TEXT_LEGEND);
    if (rhythm) lines.push(RHYTHM_LEGEND);
    lines.push('');
  }
  // 1) cellules par mesure
  const cells = tab.measures.map((m, mi) => {
    const slots = m.beats.map((b) => {
      const syms = Array.from({ length: nS }, (_, r) => { const n = b.notes.find((x) => x.s === nS - 1 - r); return n ? noteSymbol(n) : ''; });
      const r = rhythm ? rhythmSymbol(b) : '';
      const w = Math.max(3, Math.round(b.dur / 6), ...syms.map((x) => x.length + 1), r.length + 1);
      return { w, syms, r, b };
    });
    const mark = [(m.marker || sectionAt(tab, mi) || '').toUpperCase(), m.ending ? `${m.ending}.` : ''].filter(Boolean);
    const markSeg = mark.length ? `[${mark.join(' ')}]` : '';
    const tag = m.repeatEnd >= 2 ? `x${m.repeatEnd}` : '';
    const left = m.repeatStart ? ':' : '', right = m.repeatEnd ? ':|' : '|';
    const bodyW = () => slots.reduce((sum, x) => sum + x.w, 0);
    const need = markSeg.length + tag.length + 1;
    const have = left.length + bodyW() + 1 + right.length;
    if (have < need) slots[slots.length - 1].w += need - have;
    return { m, mi, slots, left, right, markSeg, tag, w: left.length + bodyW() + 1 + right.length };
  });
  // 2) systèmes (retour à la ligne selon la largeur)
  const systems = [];
  let cur = [], curW = 3;
  for (const c of cells) {
    if (cur.length && curW + c.w > width) { systems.push(cur); cur = []; curW = 3; }
    cur.push(c); curW += c.w;
  }
  if (cur.length) systems.push(cur);

  const pad = (str, n) => str + ' '.repeat(Math.max(0, n - str.length));
  for (const sys of systems) {
    let mark = '   ', chord = '   ', pm = '   ', rh = '   |'.replace('|', ' ');
    const strs = labels.map((l) => l + '|');
    for (const c of sys) {
      const lp = ' '.repeat(c.left.length), rp = ' '.repeat(1 + c.right.length);
      mark += pad(c.markSeg, c.w - c.tag.length) + c.tag;
      chord += lp + c.slots.map((sl) => pad(sl.b.chord || '', sl.w)).join('') + rp;
      let pmLine = '';
      c.slots.forEach((sl, i) => {
        const on = sl.b.notes.some((n) => n.pm), before = c.slots[i - 1]?.b.notes.some((n) => n.pm), after = c.slots[i + 1]?.b.notes.some((n) => n.pm);
        pmLine += on ? (before ? '' : 'P.M.').padEnd(sl.w - (after ? 0 : 1), '-') + (after ? '' : ' ') : ' '.repeat(sl.w);
      });
      pm += lp + pmLine + rp;
      for (let r = 0; r < nS; r++) strs[r] += c.left + c.slots.map((sl) => sl.syms[r].padEnd(sl.w, '-')).join('') + '-' + c.right;
      rh += lp + c.slots.map((sl) => pad(sl.r, sl.w)).join('') + rp;
    }
    if (/\S/.test(mark)) lines.push(mark.trimEnd());
    if (/\S/.test(chord)) lines.push(chord.trimEnd());
    if (/\S/.test(pm)) lines.push(pm.trimEnd());
    for (const x of strs) lines.push(x);
    if (rhythm) lines.push(rh.trimEnd());
    lines.push('');
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}
function sectionAt(tab, mi) { return (tab.sections || []).find((s) => s.from === mi)?.name || ''; }

// ---------- MIDI ----------
const vlq = (n) => { const out = [n & 0x7f]; while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80); return out; };
const be32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const be16 = (n) => [(n >> 8) & 255, n & 255];
const str = (s) => [...new TextEncoder().encode(s)];

function trackBytes(evts) {
  // evts: [{ tick, order, bytes }] → octets de MTrk
  evts.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const body = [];
  let last = 0;
  for (const e of evts) { body.push(...vlq(e.tick - last), ...e.bytes); last = e.tick; }
  body.push(0, 0xff, 0x2f, 0);
  return [...str('MTrk'), ...be32(body.length), ...body];
}

/**
 * Standard MIDI File (format 1, 480 ppq). Répétitions développées. Piste 1 : tempo, chiffrage, repères ; piste 2 : notes.
 * Fidélité : hauteurs, durées, liaisons, vélocités (ghost/étouffée/palm mute), bends (±2 demi-tons, notes isolées), vibrato (CC1),
 * hammer/pull/slide en legato. Le reste est listé dans warnings.
 */
export function toMidi(tab, { channel = 0, velocity = 96, program = null } = {}) {
  const warnings = new Set();
  const K = 10; // 480 ppq / 48 ticks par noire
  const tl = timeline(tab);
  const conductor = [], notes = [];
  conductor.push({ tick: 0, order: 0, bytes: [0xff, 0x03, ...vlq(str(tab.title || 'Tablature').length), ...str(tab.title || 'Tablature')] });
  const info = `Accordage ${[...tab.tuning].map((m) => midiNote(m)).join(' ')}${tab.capo ? ` capo ${tab.capo}` : ''} — BUBU LARSEN`;
  conductor.push({ tick: 0, order: 1, bytes: [0xff, 0x01, ...vlq(str(info).length), ...str(info)] });
  let lastTempo = null, lastSig = '';
  for (const m of tl.measures) {
    const tick = m.abs0 * K;
    if (m.tempo !== lastTempo) { const us = Math.round(60e6 / m.tempo); conductor.push({ tick, order: 2, bytes: [0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255] }); lastTempo = m.tempo; }
    const ts = effectiveTimeSig(tab, m.mi);
    const key = ts.join('/');
    if (key !== lastSig) { conductor.push({ tick, order: 2, bytes: [0xff, 0x58, 4, ts[0], Math.log2(ts[1]), 24, 8] }); lastSig = key; }
    const name = tab.measures[m.mi].marker || sectionAt(tab, m.mi);
    if (name && m.pass === 1) conductor.push({ tick, order: 3, bytes: [0xff, 0x06, ...vlq(str(name).length), ...str(name)] });
  }
  if (tl.measures.some((m) => tab.measures[m.mi].repeatEnd >= 2 || tab.measures[m.mi].ending)) warnings.add('Répétitions et alternatives de fin développées en notes (le MIDI n’a pas de barres de reprise).');

  const prog = program ?? (tab.tuning.length <= 5 ? 33 : 29);
  const ch = channel & 15;
  notes.push({ tick: 0, order: 0, bytes: [0xc0 | ch, prog] });
  notes.push({ tick: 0, order: 0, bytes: [0xb0 | ch, 101, 0] }, { tick: 0, order: 0, bytes: [0xb0 | ch, 100, 0] }, { tick: 0, order: 0, bytes: [0xb0 | ch, 6, 2] }, { tick: 0, order: 0, bytes: [0xb0 | ch, 38, 0] });

  const { events } = noteEvents(tab);
  const byBeat = new Map();
  for (const e of events) byBeat.set(e.tk, (byBeat.get(e.tk) || 0) + 1);
  const bendVal = (semis) => Math.max(0, Math.min(16383, 8192 + Math.round((semis / 2) * 8191)));
  const pb = (tick, v) => notes.push({ tick, order: 1, bytes: [0xe0 | ch, v & 127, (v >> 7) & 127] });
  for (const e of events) {
    const on = e.tk * K;
    let len = e.tdur * K;
    let vel = Math.round(velocity * e.vel);
    if (e.pm) { len = Math.max(K * 2, Math.round(len * 0.55)); warnings.add('Palm mute (P.M.) : rendu par des notes raccourcies — le MIDI ne porte pas l’indication elle-même.'); }
    if (e.mute) { len = Math.min(len, K * 3); vel = Math.min(vel, 52); warnings.add('Notes étouffées (x) : exportées comme notes très courtes de faible vélocité (le MIDI n’a pas de note « morte »).'); }
    if (e.ghost) warnings.add('Notes fantômes : exportées avec une vélocité réduite.');
    let off = on + len;
    // legato (hammer/pull/slide) : la note précédente se prolonge un peu sous la suivante
    if (e.legato) warnings.add('Hammer-on / pull-off / glissés : rendus par des notes liées en legato (pas de glissando continu).');
    const note = Math.max(0, Math.min(127, e.pitch));
    if (e.bend) {
      if (byBeat.get(e.tk) > 1) warnings.add('Bends dans un accord : ignorés (un canal MIDI = un seul pitch-bend).');
      else {
        const to = Math.min(e.bend, 2);
        if (e.bend > 2) warnings.add('Bends au-delà d’un ton : limités à +2 demi-tons (plage pitch-bend standard).');
        const steps = 6, up = Math.max(K, Math.round(len * 0.25));
        for (let i = 1; i <= steps; i++) pb(on + Math.round((up * i) / steps), bendVal((to * i) / steps));
        if (e.release != null) { const r0 = on + Math.round(len * 0.7); for (let i = 1; i <= steps; i++) pb(r0 + Math.round((K * 4 * i) / steps), bendVal(to + ((Math.max(0, Math.min(2, e.release)) - to) * i) / steps)); }
        pb(off + 1, 8192);
      }
    }
    if (e.vib) { notes.push({ tick: on, order: 1, bytes: [0xb0 | ch, 1, 70] }, { tick: off, order: 1, bytes: [0xb0 | ch, 1, 0] }); }
    if (e.slide === 'in' || e.slide === 'out-up' || e.slide === 'out-down') warnings.add('Glissés d’entrée/sortie : non rendus en MIDI.');
    if (e.harm) warnings.add('Harmoniques : exportées à leur hauteur réelle (sans timbre d’harmonique).');
    notes.push({ tick: on, order: 3, bytes: [0x90 | ch, note, Math.max(1, Math.min(127, vel))] });
    notes.push({ tick: off + (e.legato ? 0 : 0), order: 2, bytes: [0x80 | ch, note, 0] });
  }
  if (tab.measures.some((m) => m.beats.some((b) => b.barre))) warnings.add('Indications de barré : non portées par le MIDI.');
  const header = [...str('MThd'), ...be32(6), ...be16(1), ...be16(2), ...be16(480)];
  const bytes = new Uint8Array([...header, ...trackBytes(conductor), ...trackBytes(notes)]);
  return { bytes, warnings: [...warnings], notes: events.length };
}

/** Relecture minimale d'un SMF (contrôle et tests) : pistes → événements décodés. */
export function parseMidi(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (tag(0) !== 'MThd') throw new Error('Pas un fichier MIDI');
  const format = v.getUint16(8), ntrk = v.getUint16(10), ppq = v.getUint16(12);
  let p = 14;
  const tracks = [];
  for (let t = 0; t < ntrk; t++) {
    if (tag(p) !== 'MTrk') throw new Error('Piste MIDI corrompue');
    const end = p + 8 + v.getUint32(p + 4);
    p += 8;
    let tick = 0, run = 0;
    const ev = [];
    const rv = () => { let n = 0, b; do { b = v.getUint8(p++); n = (n << 7) | (b & 127); } while (b & 128); return n; };
    while (p < end) {
      tick += rv();
      let st = v.getUint8(p);
      if (st === 0xff) {
        const type = v.getUint8(p + 1); p += 2; const len = rv();
        ev.push({ tick, meta: type, data: new Uint8Array(bytes.buffer, bytes.byteOffset + p, len) }); p += len;
      } else {
        if (st & 0x80) { run = st; p++; } else st = run;
        const kind = st >> 4, c = st & 15;
        const a = v.getUint8(p++), b = kind === 0xc || kind === 0xd ? null : v.getUint8(p++);
        ev.push({ tick, kind, ch: c, a, b });
      }
    }
    tracks.push(ev);
  }
  return { format, ppq, tracks };
}
export { TPQ, measureCapacity };
