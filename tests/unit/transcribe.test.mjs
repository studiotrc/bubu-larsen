// Transcription JOUE → TAB, éprouvée sur des prises synthétiques : riff connu → guitare saturée (pédale + ampli + baffle),
// fuite du métronome, souffle, retard de l'interface. Rien ici ne remplace l'essai sur une vraie guitare.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateRiff } from '../../app/js/tab/riffgen.js';
import { noteEvents, renderEvents, clickTimes, renderClick } from '../../app/js/tab/events.js';
import { RIGS } from '../../app/js/audio/guitarRig.js';
import { validateTab, notePitch, timeline, measureCapacity } from '../../app/js/tab/model.js';
import { transcribe, detectOnsets } from '../../app/js/tab/transcribe.js';

const SR = 44100, LEAD = 1.2;

function take(style, tuning, seed, lat = 0.05) {
  const tab = generateRiff({ style, tuning, bars: 4, seed });
  const { events, total } = noteEvents(tab);
  const rig = { ...RIGS[style], delay: { mix: 0 }, reverb: { mix: 0 } };
  const pcm = renderEvents(events, SR, { instrument: 'heavy', rig, lead: LEAD + lat, length: LEAD + lat + total + 1.5, double: false });
  const clk = renderClick(clickTimes(tab).times, SR, { lead: LEAD, length: pcm.length / SR });
  let r = seed * 99991;
  for (let i = 0; i < pcm.length; i++) { r = (r * 1103515245 + 12345) & 0x7fffffff; pcm[i] = 0.8 * pcm[i] + 0.15 * clk[i] + 0.003 * ((r / 0x7fffffff) * 2 - 1); }
  return { tab, events, pcm, lat };
}

function attacks(tab) {
  const out = [];
  for (const e of timeline(tab).beats) {
    const b = e.beat;
    if (b.rest || !b.notes.length || b.notes.every((n) => n.tie)) continue;
    const ps = b.notes.map((n) => notePitch(tab, n)).sort((a, c) => a - c);
    out.push({ tick: e.abs, kind: ps.length >= 2 && ps[1] - ps[0] === 7 ? 'chord' : 'note', midi: ps[0] });
  }
  return out;
}

function score(ref, got) {
  const used = new Set(); let hit = 0;
  for (const a of ref) {
    const k = got.findIndex((g, i) => !used.has(i) && g.tick === a.tick && g.kind === a.kind && g.midi === a.midi);
    if (k >= 0) { used.add(k); hit++; }
  }
  return { recall: hit / ref.length, extra: got.length - used.size };
}

test('attaques retrouvées à 30 ms près, malgré la saturation et le clic du métronome', () => {
  const { events, pcm, lat } = take('sludge', 'dropC', 1);
  const ref = [...new Set(events.map((e) => +(e.t + LEAD + lat).toFixed(3)))];
  const { onsets } = detectOnsets(pcm, SR);
  const found = ref.filter((t) => onsets.some((o) => Math.abs(o.t - t) < 0.03)).length;
  assert.ok(found / ref.length >= 0.9, `${found}/${ref.length}`);
  assert.ok(onsets.length <= ref.length * 1.3, `${onsets.length} attaques pour ${ref.length}`);
});

test('riff sludge rejoué : TAB valide, 4 mesures pleines, au moins 85 % des attaques au bon temps et à la bonne hauteur', () => {
  for (const [tuning, seed] of [['dropC', 2], ['standard', 3]]) {
    const { tab, pcm } = take('sludge', tuning, seed);
    const res = transcribe(pcm, SR, { tuning, tempo: tab.tempo, bars: 4, gridStart: LEAD });
    assert.equal(validateTab(res.tab).length, 0);
    assert.equal(res.tab.measures.length, 4);
    res.tab.measures.forEach((m, i) => assert.equal(m.beats.reduce((s, b) => s + b.dur, 0), measureCapacity(res.tab, i)));
    const { recall, extra } = score(attacks(tab), res.notes);
    assert.ok(recall >= 0.85, `${tuning}/${seed} : ${(recall * 100).toFixed(0)} %`);
    assert.ok(extra <= 4, `${tuning}/${seed} : ${extra} en trop`);
  }
});

test('accords de puissance reconnus comme tels (fondamentale sur la corde grave, quinte au-dessus)', () => {
  const { tab, pcm } = take('doom', 'dropC', 2);
  const res = transcribe(pcm, SR, { tuning: 'dropC', tempo: tab.tempo, bars: 4, gridStart: LEAD });
  const chords = res.notes.filter((n) => n.kind === 'chord');
  assert.ok(chords.length >= 4);
  const roots = new Set(attacks(tab).filter((a) => a.kind === 'chord').map((a) => a.midi));
  assert.ok(chords.filter((c) => roots.has(c.midi)).length / chords.length >= 0.8);
  for (const m of res.tab.measures) for (const b of m.beats) if (b.notes.length >= 2) {
    const ps = b.notes.map((n) => notePitch(res.tab, n)).sort((a, c) => a - c);
    assert.equal(ps[1] - ps[0], 7, 'quinte juste');
  }
});

test('retard de l’interface estimé (la prise arrive après le clic)', () => {
  const { tab, pcm, lat } = take('sludge', 'standard', 4, 0.07);
  const res = transcribe(pcm, SR, { tuning: 'standard', tempo: tab.tempo, bars: 4, gridStart: LEAD });
  assert.ok(Math.abs(res.offset - lat) < 0.02, `estimé ${res.offset.toFixed(3)} s pour ${lat} s`);
});

test('silence : aucune note inventée, TAB vide mais valide', () => {
  const pcm = new Float32Array(SR * 8);
  let r = 7; for (let i = 0; i < pcm.length; i++) { r = (r * 1103515245 + 12345) & 0x7fffffff; pcm[i] = 0.002 * ((r / 0x7fffffff) * 2 - 1); }
  const res = transcribe(pcm, SR, { tuning: 'standard', tempo: 120, bars: 2, gridStart: 1 });
  assert.equal(res.notes.length, 0);
  assert.equal(validateTab(res.tab).length, 0);
  assert.equal(res.tab.measures.length, 2);
});
