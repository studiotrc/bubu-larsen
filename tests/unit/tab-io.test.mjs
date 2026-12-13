import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../../app/js/tab/model.js';
import { toText, toMidi, parseMidi } from '../../app/js/tab/export.js';
import { toMusicXML, fromMusicXML, parseXml } from '../../app/js/tab/musicxml.js';
import { toPDF } from '../../app/js/tab/pdf.js';
import { fromAscii } from '../../app/js/tab/ascii.js';
import { noteEvents, renderEvents, clickTimes, renderClick } from '../../app/js/tab/events.js';
import { encodeWav, encodeAiff, decodeWav } from '../../app/js/audio/encode.js';

const D_STD = [38, 43, 48, 53, 57, 62];
function sample() {
  const tab = T.createTab({ title: 'RIFF 001', measures: 3, tempo: 100, tuning: D_STD });
  for (const m of tab.measures) { m.beats = []; for (let i = 0; i < 8; i++) m.beats.push({ dur: 24, notes: [], rest: true }); }
  const put = (m, b, s, f, t = {}) => T.setNote(tab, m, b, s, f, t);
  put(0, 0, 0, 0, { pm: true }); put(0, 1, 0, 0, { pm: true }); put(0, 2, 0, 3, { link: 'h' }); put(0, 2, 1, 5); put(0, 3, 0, 5);
  put(0, 4, 2, 7, { bend: { to: 2, release: 0 } }); put(0, 5, 3, 12, { harm: 'nat' }); put(0, 6, 0, 10, { ghost: true });
  tab.measures[1].repeatStart = true; tab.measures[1].marker = 'Riff A'; put(1, 0, 0, 10, { slide: 'to' }); put(1, 2, 0, 12, { vib: true });
  tab.measures[2].beats = [{ dur: 48, notes: [{ s: 0, f: 0 }] }, { dur: 96, notes: [{ s: 0, f: 0 }, { s: 1, f: 2 }] }, { dur: 16, notes: [{ s: 0, f: 5 }] }, { dur: 16, notes: [{ s: 0, f: 5 }] }, { dur: 16, notes: [{ s: 0, f: 5 }] }];
  tab.measures[2].repeatEnd = 3;
  return tab;
}
const flat = (tab) => tab.measures.map((m) => ({ rs: !!m.repeatStart, re: m.repeatEnd || 0, mk: m.marker || '', beats: m.beats.map((b) => [b.dur, b.notes.map((n) => `${n.s}:${n.f}:${['link', 'slide', 'pm', 'ghost', 'vib', 'harm'].map((k) => n[k] || '').join('')}${n.bend ? `b${n.bend.to}r${n.bend.release}` : ''}`)]) }));

test('texte : la TAB ASCII est lisible, alignée, avec ligne de rythme et légende', () => {
  const tab = sample();
  const txt = toText(tab);
  const lines = txt.split('\n');
  const strLines = lines.filter((l) => /^[A-G]#?\s?\|/.test(l));
  assert.equal(strLines.length % 6, 0);
  const first = strLines.slice(0, 6);
  assert.equal(new Set(first.map((l) => l.length)).size, 1, 'toutes les cordes ont la même longueur');
  assert.ok(first.some((l) => l.includes('7b9r7')), 'bend 7b9r7');
  assert.ok(first.some((l) => l.includes('<12>')), 'harmonique');
  assert.ok(first.some((l) => l.includes('(10)')), 'fantôme');
  assert.ok(txt.includes('P.M.---'), 'palm mute');
  assert.ok(txt.includes('[RIFF A]'), 'repère de section');
  assert.ok(/x3/.test(txt) && /:\|/.test(txt), 'reprise x3');
  assert.ok(/Ligne du bas/.test(txt), 'légende rythme');
  assert.ok(/e3 e3 e3/.test(txt) || /e3\s+e3\s+e3/.test(txt), 'triolets');
});

test('texte : réimport de notre propre export (notes, durées, techniques, reprises)', () => {
  const tab = sample();
  const { tab: back } = fromAscii(toText(tab), { tempo: 100 });
  assert.deepEqual(back.tuning, D_STD, 'accordage déduit des étiquettes');
  assert.deepEqual(flat(back), flat(tab));
  assert.deepEqual(T.validateTab(back), []);
});

test('texte : une tablature classique sans rythme est importée avec avertissement', () => {
  const classic = `e|-------5-7-----7-|-8-----8-2-----2-|
B|-----5-----5-----|-----5-------3---|
G|---5---------5---|-------5-------2-|
D|-7-------6-------|-5-------4-------|
A|-----------------|-----------------|
E|-----------------|-----------------|`;
  const { tab, warnings } = fromAscii(classic);
  assert.equal(tab.measures.length, 2);
  assert.ok(warnings.some((w) => /rythme/i.test(w)));
  const first = tab.measures[0].beats.filter((b) => !b.rest).map((b) => b.notes.map((n) => `${n.s}:${n.f}`).join('+'));
  assert.deepEqual(first, ['2:7', '3:5', '4:5', '5:5', '2:6+5:7', '4:5', '3:5', '5:7']);
  assert.deepEqual(T.validateTab(tab), []);
  assert.throws(() => fromAscii('juste du texte'), /Aucune tablature/);
});

test('MIDI : SMF valide, tempo, répétitions développées, hauteurs exactes, pitch-bend', () => {
  const tab = sample();
  const { bytes, warnings } = toMidi(tab);
  const mid = parseMidi(bytes);
  assert.equal(mid.format, 1); assert.equal(mid.ppq, 480); assert.equal(mid.tracks.length, 2);
  const tempo = mid.tracks[0].find((e) => e.meta === 0x51);
  assert.equal((tempo.data[0] << 16) | (tempo.data[1] << 8) | tempo.data[2], 600000, '100 BPM = 600000 µs');
  assert.ok(mid.tracks[0].some((e) => e.meta === 0x06 && new TextDecoder().decode(e.data) === 'Riff A'), 'marqueur de section');
  const ons = mid.tracks[1].filter((e) => e.kind === 9 && e.b > 0);
  const offs = mid.tracks[1].filter((e) => e.kind === 8 || (e.kind === 9 && e.b === 0));
  assert.equal(ons.length, offs.length, 'chaque note a son extinction');
  // mesure 1 jouée 1 fois, mesures 2-3 jouées 3 fois : 9 attaques dans la mesure 1 ; vérifie la première note : corde grave Ré (38) case 0
  assert.equal(ons[0].a, 38);
  assert.equal(ons[0].tick, 0);
  const total = Math.max(...mid.tracks[1].map((e) => e.tick));
  assert.ok(total >= (192 + 2 * 3 * 192) * 10 - 10, 'durée = 1 + 2×3 mesures développées');
  assert.ok(mid.tracks[1].some((e) => e.kind === 14), 'pitch-bend du bend');
  assert.ok(warnings.some((w) => /Répétitions/.test(w)), 'avertit des reprises développées');
  assert.ok(warnings.some((w) => /Hammer/.test(w)), 'avertit du legato');
  // harmonique naturelle case 12 sur la corde 3 (Fa3=53) : sonne l'octave de la corde à vide, 53+12 = 65
  assert.ok(ons.some((e) => e.a === 65));
});

test('MusicXML : aller-retour fidèle (accordage, notes, techniques, reprises, tempo, sections)', () => {
  const tab = sample();
  tab.measures[1].tempo = 140;
  T.setSection(tab, 'Riff A', 0, 2);
  delete tab.measures[1].marker;
  const { xml, warnings } = toMusicXML(tab);
  assert.ok(xml.startsWith('<?xml'));
  assert.ok(xml.includes('<sign>TAB</sign>') && xml.includes('<staff-lines>6</staff-lines>'));
  assert.deepEqual(warnings, []);
  const { tab: back } = fromMusicXML(xml);
  assert.equal(back.title, 'RIFF 001');
  assert.deepEqual(back.tuning, D_STD);
  assert.equal(back.tempo, 100); assert.equal(back.measures[1].tempo, 140);
  assert.equal(back.sections[0].name, 'Riff A');
  const norm = (t) => { const f = flat(t); f.forEach((m) => { m.mk = ''; }); return f; };
  assert.deepEqual(norm(back), norm(tab));
  assert.deepEqual(T.validateTab(back), []);
});

test('MusicXML : fichiers invalides refusés, partition sans TAB convertie avec avertissement', () => {
  assert.throws(() => fromMusicXML('<score-partwise><part'), /mal formé|XML/);
  assert.throws(() => fromMusicXML('<score-timewise version="3.1"></score-timewise>'), /timewise/);
  assert.throws(() => fromMusicXML('<html></html>'), /pas un MusicXML/);
  const xml = `<?xml version="1.0"?><score-partwise version="3.1"><part-list><score-part id="P1"><part-name>G</part-name></score-part></part-list>
  <part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
  <note><pitch><step>E</step><octave>2</octave></pitch><duration>2</duration><type>half</type></note>
  <note><pitch><step>A</step><octave>2</octave></pitch><duration>2</duration><type>half</type></note></measure></part></score-partwise>`;
  const { tab, warnings } = fromMusicXML(xml);
  assert.ok(warnings.some((w) => /déduit/i.test(w)));
  const notes = tab.measures[0].beats.filter((b) => !b.rest);
  assert.equal(notes.length, 2);
  assert.equal(notes[0].dur, 96);
  assert.equal(T.notePitch(tab, notes[0].notes[0]), 40);
  assert.equal(T.notePitch(tab, notes[1].notes[0]), 45);
  assert.equal(parseXml('<a x="1 &amp; 2"><b>t&lt;</b></a>').kids[0].text, 't<');
});

test('PDF : structure valide (xref, pages), plusieurs pages pour une longue tablature', () => {
  const tab = sample();
  const r = toPDF(tab);
  const s = new TextDecoder('latin1').decode(r.bytes);
  assert.ok(s.startsWith('%PDF-1.4'));
  assert.ok(s.trimEnd().endsWith('%%EOF'));
  const xrefPos = Number(/startxref\n(\d+)/.exec(s)[1]);
  assert.equal(s.slice(xrefPos, xrefPos + 4), 'xref');
  const entries = [...s.slice(xrefPos).matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]));
  entries.forEach((off, i) => assert.ok(s.slice(off).startsWith(`${i + 1} 0 obj`), `objet ${i + 1} à l’offset ${off}`));
  assert.equal(r.pages, 1);
  const long = T.createTab({ title: 'Long', measures: 60, tuning: D_STD });
  const lr = toPDF(long);
  assert.ok(lr.pages >= 2);
  assert.match(new TextDecoder('latin1').decode(lr.bytes), new RegExp(`/Count ${lr.pages}`));
});

test('événements : liaison, silence qui étouffe, trémolo, durée de rendu', () => {
  const tab = T.createTab({ measures: 1, tuning: D_STD, tempo: 120 });
  tab.measures[0].beats = [{ dur: 48, notes: [{ s: 0, f: 0 }] }, { dur: 48, notes: [{ s: 0, f: 0, tie: true }] }, { dur: 48, notes: [], rest: true }, { dur: 48, notes: [{ s: 1, f: 2, trem: true }] }];
  const { events, total } = noteEvents(tab);
  assert.equal(total, 2);
  const first = events[0];
  assert.equal(first.dur, 1, 'la liaison prolonge la note (2 noires à 120 BPM = 1 s)');
  assert.ok(Math.abs(first.cut - 1) < 1e-6 || first.cut <= 1.0001, 'le silence coupe la corde');
  assert.equal(events.filter((e) => e.s === 1).length, 4, 'trémolo = 4 doubles-croches par noire');
  assert.equal(first.tdur, 96);
  const sr = 22050;
  const pcm = renderEvents(events, sr, { instrument: 'clean' });
  assert.ok(pcm.length > sr * 2);
  let peak = 0, energy = 0;
  for (const v of pcm) { peak = Math.max(peak, Math.abs(v)); energy += v * v; }
  assert.ok(peak > 0.5 && peak <= 0.86, `crête ${peak}`);
  assert.ok(energy > 1);
  const slow = noteEvents(tab, { speed: 0.5 });
  assert.ok(Math.abs(slow.total - 4) < 1e-9, 'vitesse 50 % = durée doublée');
  assert.equal(slow.events[0].pitch, events[0].pitch, 'la vitesse ne change pas les hauteurs');
});

test('métronome : un clic par temps, accent sur le 1, suit les changements de tempo', () => {
  const tab = T.createTab({ measures: 2, tempo: 120, timeSig: [4, 4] });
  tab.measures[1].tempo = 60;
  const { times, total } = clickTimes(tab);
  assert.equal(times.length, 8);
  assert.deepEqual(times.map((t) => t.accent), [true, false, false, false, true, false, false, false]);
  assert.ok(Math.abs(times[1].t - 0.5) < 1e-9); assert.ok(Math.abs(times[5].t - (2 + 1)) < 1e-9);
  assert.ok(Math.abs(total - 6) < 1e-9);
  const pcm = renderClick(times, 8000, { length: total + 0.2 });
  assert.ok(pcm.some((v) => Math.abs(v) > 0.3));
});

test('WAV / AIFF : écriture exacte et relecture', () => {
  const sr = 44100;
  const ch = [Float32Array.from({ length: 1000 }, (_, i) => Math.sin(i / 10) * 0.5)];
  for (const bits of [16, 24, 32]) {
    const wav = encodeWav(ch, sr, { bits });
    const back = decodeWav(wav);
    assert.equal(back.sampleRate, sr);
    let err = 0; for (let i = 0; i < 1000; i++) err = Math.max(err, Math.abs(back.channels[0][i] - ch[0][i]));
    assert.ok(err < (bits === 16 ? 1e-4 : 1e-6), `bits ${bits} erreur ${err}`);
  }
  const stereo = decodeWav(encodeWav([ch[0], ch[0].map((v) => -v)], sr));
  assert.equal(stereo.channels.length, 2);
  const aiff = encodeAiff(ch, sr, { bits: 16 });
  const dv = new DataView(aiff.buffer);
  assert.equal(String.fromCharCode(...aiff.slice(0, 4)), 'FORM'); assert.equal(String.fromCharCode(...aiff.slice(8, 12)), 'AIFF');
  assert.equal(dv.getUint32(4), aiff.length - 8);
  assert.equal(dv.getUint16(20), 1); assert.equal(dv.getUint32(22), 1000); assert.equal(dv.getUint16(26), 16);
  assert.deepEqual([...aiff.slice(28, 38)], [0x40, 0x0e, 0xac, 0x44, 0, 0, 0, 0, 0, 0], '44100 Hz en flottant 80 bits');
  assert.equal(dv.getInt16(54), Math.round(ch[0][0] * 32767));
  assert.equal(dv.getInt16(56), Math.round(ch[0][1] * 32767));
  assert.throws(() => encodeAiff(ch, sr, { bits: 32 }), /AIFF/);
});
