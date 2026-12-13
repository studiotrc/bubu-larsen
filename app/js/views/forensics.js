// RIFF LAB › FORENSICS : analyse réelle d'une prise (forme d'onde, transitoires, harmoniques, résonances, bruit, spectre, niveaux),
// sélection de zones réutilisables (stockées avec la prise, envoyées au Noise Generator).
import { h, fmtDate, fmtDur } from '../lib/dom.js';
import * as db from '../lib/db.js';
import { go } from '../router.js';
import { emptyExperiment } from '../lib/models.js';
import { section, selectEl, field, toast, promptBox, confirmBox, empty } from '../ui/common.js';
import { storeTake } from '../ui/takes.js';
import { pickFile, saveFile } from '../lib/platform.js';
import { toWav } from '../noise/host.js';
import { decodeToMono } from '../audio/analysis.js';
import { forensicAnalysis, logSpectrogram, zoneStats } from '../audio/forensics.js';
import { getZones, addZone, removeZone, renameZone } from '../audio/zones.js';
import { thermalRGB } from '../ui/thermal.js';

const fdb = (v, d = 1) => (v == null || !Number.isFinite(v) ? '—' : `${v.toFixed(d)} dB`);
const fhz = (f) => (f == null ? '—' : f >= 1000 ? `${(f / 1000).toFixed(2)} kHz` : `${f.toFixed(1)} Hz`);
const clock = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;

export async function forensicsTool(seed) {
  const S = { blobId: seed?.blobId || null, data: null, sr: 44100, A: null, spg: null, sel: null, zones: [], src: null, ctx: null };
  const takes = async () => (await db.getAll('blobs')).filter((b) => b.kind === 'audio' && !b.deletedAt).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const sel = h('select', { 'aria-label': 'Prise à analyser' });
  const stage = h('div', { class: 'fx-stage' });
  const out = h('div', { class: 'stack', style: { gap: '26px' } });
  const status = h('p', { class: 'muted', role: 'status' });

  async function fillPicker(value) {
    const list = await takes();
    sel.replaceChildren(h('option', { value: '' }, '— choisir une prise —'), ...list.map((t) => h('option', { value: t.id }, `${t.name || 'Prise'} · ${fmtDate(t.createdAt)}${t.duration ? ' · ' + fmtDur(t.duration) : ''}`)));
    sel.value = list.some((t) => t.id === value) ? value : '';
  }
  const stop = () => { try { S.src?.stop(); } catch { /* déjà arrêté */ } S.src = null; };
  async function playRange(t0, t1) {
    stop();
    S.ctx = S.ctx || new (window.AudioContext || window.webkitAudioContext)();
    await S.ctx.resume?.();
    const a = Math.max(0, Math.floor(t0 * S.sr)), b = Math.min(S.data.length, Math.ceil(t1 * S.sr));
    if (b - a < 64) return;
    const buf = S.ctx.createBuffer(1, b - a, S.sr); buf.getChannelData(0).set(S.data.subarray(a, b));
    const g = S.ctx.createGain(); g.gain.value = 0.9; const src = S.ctx.createBufferSource(); src.buffer = buf; src.connect(g).connect(S.ctx.destination); src.onended = () => { if (S.src === src) S.src = null; }; src.start(); S.src = src;
  }

  async function load(blobId) {
    stop(); S.blobId = blobId; S.sel = null; out.replaceChildren(); stage.replaceChildren();
    if (!blobId) { out.append(empty('CHOISIS UNE PRISE', 'Forensics mesure ce qu’il y a vraiment dans l’enregistrement : transitoires, harmoniques, résonances, bruit de fond, niveaux.')); return; }
    status.textContent = 'Analyse en cours…';
    try {
      const rec = await db.getBlobRec(blobId); if (!rec?.blob) throw new Error('prise introuvable');
      const dec = await decodeToMono(rec.blob, { maxSeconds: 180 });
      S.data = dec.data; S.sr = dec.sampleRate;
      await new Promise((r) => setTimeout(r, 0));
      S.A = forensicAnalysis(S.data, S.sr);
      await new Promise((r) => setTimeout(r, 0));
      S.spg = logSpectrogram(S.data, S.sr);
      S.zones = await getZones(blobId);
      status.textContent = '';
      draw(rec);
    } catch (e) { status.textContent = ''; out.replaceChildren(h('p', { class: 'note' }, `Analyse impossible : ${e.message}. Le format n'est peut-être pas décodable par ce navigateur.`)); }
  }

  // ---- scène : forme d'onde + spectrogramme + zones + sélection ----
  const T = () => S.data.length / S.sr;
  function drawStage() {
    const dur = T();
    const wave = h('canvas', { class: 'fx-wave', height: 150, 'aria-label': 'Forme d’onde avec transitoires' });
    const spg = h('canvas', { class: 'fx-spg', height: 240, 'aria-label': 'Spectrogramme thermique' });
    const bands = h('div', { class: 'fx-bands' });
    const selBox = h('div', { class: 'fx-sel', hidden: true });
    const ticks = [50, 100, 200, 500, 1000, 2000, 5000, 10000, 15000].map((f) => { const { fMin, fMax } = S.spg; const y = (1 - Math.log(f / fMin) / Math.log(fMax / fMin)) * 100; return y < 0 || y > 100 ? '' : h('span', { class: 'nz-spg__tick mono', style: { top: `calc(${y}% - 7px)` } }, f >= 1000 ? `${f / 1000}k` : String(f)); });
    const head = h('div', { class: 'fx-time mono' }, h('span', null, '0:00'), h('span', null, clock(dur)));
    stage.replaceChildren(head, h('div', { class: 'fx-plot' }, wave, spg, bands, selBox, ...ticks));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const paint = () => {
      const W = Math.max(200, Math.round(stage.clientWidth * dpr));
      // forme d'onde
      wave.width = W; wave.height = Math.round(150 * dpr); const g = wave.getContext('2d'), H = wave.height;
      g.fillStyle = '#11100F'; g.fillRect(0, 0, W, H); g.strokeStyle = '#34312C'; g.beginPath(); g.moveTo(0, H / 2); g.lineTo(W, H / 2); g.stroke();
      g.fillStyle = '#E9E5DC'; const per = S.data.length / W;
      for (let x = 0; x < W; x++) { let mn = 0, mx = 0; const a = Math.floor(x * per), b = Math.min(S.data.length, Math.floor((x + 1) * per) + 1); for (let i = a; i < b; i++) { const v = S.data[i]; if (v < mn) mn = v; if (v > mx) mx = v; } g.fillRect(x, H / 2 - mx * H * 0.47, 1, Math.max(1, (mx - mn) * H * 0.47)); }
      g.fillStyle = '#FCA22A'; for (const t of S.A.transients) { const x = Math.round((t.t / dur) * W); g.fillRect(x, 0, Math.max(1, dpr), H); g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 7 * dpr, 0); g.lineTo(x, 9 * dpr); g.fill(); }
      // spectrogramme
      const { rows, frames, db: D } = S.spg; spg.width = W; spg.height = Math.round(240 * dpr);
      const off = document.createElement('canvas'); off.width = frames; off.height = rows; const og = off.getContext('2d'), img = og.createImageData(frames, rows);
      let mx = -200; for (let i = 0; i < D.length; i++) if (D[i] > mx) mx = D[i];
      const lo = mx - 85;
      for (let f = 0; f < frames; f++) for (let r = 0; r < rows; r++) { const t = Math.min(1, Math.max(0, (D[f * rows + r] - lo) / 85)); const [R, G, B] = thermalRGB(t); const o = ((rows - 1 - r) * frames + f) * 4; img.data[o] = R; img.data[o + 1] = G; img.data[o + 2] = B; img.data[o + 3] = 255; }
      og.putImageData(img, 0, 0); const sg = spg.getContext('2d'); sg.imageSmoothingEnabled = true; sg.drawImage(off, 0, 0, spg.width, spg.height);
    };
    paint();
    const place = (el, t0, t1) => { el.style.left = `${(t0 / dur) * 100}%`; el.style.width = `${Math.max(0.2, ((t1 - t0) / dur) * 100)}%`; };
    const drawBands = () => { bands.replaceChildren(...S.zones.map((z) => { const d = h('div', { class: 'fx-band', title: z.label }, h('span', null, z.label)); place(d, z.t0, z.t1); return d; })); };
    const showSel = () => { if (!S.sel) { selBox.hidden = true; return; } selBox.hidden = false; place(selBox, S.sel.t0, S.sel.t1); };
    stage.redraw = () => { drawBands(); showSel(); };
    drawBands();
    const plot = stage.querySelector('.fx-plot');
    const tAt = (e) => { const r = plot.getBoundingClientRect(); return Math.min(dur, Math.max(0, ((e.clientX - r.left) / r.width) * dur)); };
    let anchor = null;
    plot.addEventListener('pointerdown', (e) => { plot.setPointerCapture(e.pointerId); anchor = tAt(e); S.sel = { t0: anchor, t1: anchor }; showSel(); });
    plot.addEventListener('pointermove', (e) => { if (anchor == null) return; const t = tAt(e); S.sel = { t0: Math.min(anchor, t), t1: Math.max(anchor, t) }; showSel(); });
    const end = () => { if (anchor == null) return; anchor = null; if (S.sel && S.sel.t1 - S.sel.t0 < 0.03) S.sel = null; showSel(); drawSelInfo(); };
    plot.addEventListener('pointerup', end); plot.addEventListener('pointercancel', end);
    stage.__repaint = paint;
  }

  const selInfo = h('div', { class: 'stack' });
  const zoneList = h('div', { class: 'stack', style: { gap: '10px' } });
  function drawSelInfo() {
    selInfo.replaceChildren();
    if (!S.sel) { selInfo.append(h('p', { class: 'muted' }, 'Glisse sur la forme d’onde ou le spectrogramme pour sélectionner une zone (un coup de médiator, une résonance, un larsen…).')); return; }
    const st = zoneStats(S.data, S.sr, S.sel.t0, S.sel.t1);
    selInfo.append(
      h('p', null, h('b', null, `${clock(S.sel.t0)} → ${clock(S.sel.t1)}`), ` · ${(S.sel.t1 - S.sel.t0).toFixed(2)} s`, st ? ` · crête ${fdb(st.levels.peakDb)} · RMS ${fdb(st.levels.rmsDb)} · hauteur ${st.f0 ? fhz(st.f0) : '— (non fiable)'} · ${st.transients} attaque(s)` : ' · trop court pour être mesuré'),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', type: 'button', onclick: () => playRange(S.sel.t0, S.sel.t1) }, '▶ ÉCOUTER'),
        h('button', { class: 'btn', type: 'button', onclick: () => stop() }, '■ STOP'),
        h('button', { class: 'btn btn--solid', type: 'button', onclick: saveZone }, 'ENREGISTRER LA ZONE'),
        h('button', { class: 'btn', type: 'button', onclick: async () => { const z = await saveZone(); if (z) go(`/lab/noise?zone=${S.blobId}:${z.id}`); } }, 'ENVOYER AU NOISE GENERATOR')));
  }
  async function saveZone() {
    if (!S.sel) return null;
    try { const z = await addZone(S.blobId, { t0: S.sel.t0, t1: S.sel.t1 }); S.zones = await getZones(S.blobId); S.sel = null; stage.redraw(); drawSelInfo(); drawZones(); toast('Zone enregistrée avec la prise.'); return z; } catch (e) { toast(e.message, { error: true }); return null; }
  }
  function drawZones() {
    zoneList.replaceChildren(S.zones.length ? '' : h('p', { class: 'muted' }, 'Aucune zone enregistrée pour cette prise.'));
    for (const z of S.zones) {
      const st = zoneStats(S.data, S.sr, z.t0, z.t1);
      zoneList.append(h('div', { class: 'ver', 'data-zone': z.id },
        h('div', { class: 'ver__t' }, h('b', null, z.label), h('small', { class: 'muted' }, ` ${clock(z.t0)} → ${clock(z.t1)}${st ? ` · ${fdb(st.levels.peakDb)} crête${st.f0 ? ' · ' + fhz(st.f0) : ''}` : ''}`)),
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn btn--sm', type: 'button', onclick: () => playRange(z.t0, z.t1) }, '▶'),
          h('button', { class: 'btn btn--sm', type: 'button', onclick: () => go(`/lab/noise?zone=${S.blobId}:${z.id}`) }, 'ENVOYER AU NOISE'),
          h('button', { class: 'btn btn--sm', type: 'button', onclick: () => { const x = S.data.slice(Math.max(0, Math.floor(z.t0 * S.sr)), Math.min(S.data.length, Math.ceil(z.t1 * S.sr))); saveFile(toWav({ L: x, R: x, sr: S.sr }, 24), `${(z.label || 'zone').replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'zone'}.wav`); } }, 'EXPORTER EN WAV'),
          h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { const t = await promptBox({ title: 'RENOMMER LA ZONE', label: 'NOM', value: z.label, confirmLabel: 'OK' }); if (t) { await renameZone(S.blobId, z.id, t); S.zones = await getZones(S.blobId); stage.redraw(); drawZones(); } } }, 'RENOMMER'),
          h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { if (!(await confirmBox({ title: 'SUPPRIMER LA ZONE', message: 'Seule la sélection est supprimée, jamais l’enregistrement.', confirmLabel: 'SUPPRIMER' }))) return; await removeZone(S.blobId, z.id); S.zones = await getZones(S.blobId); stage.redraw(); drawZones(); } }, 'SUPPRIMER'))));
    }
  }

  const tbl = (head, rows) => h('table', { class: 'data' }, h('thead', null, h('tr', null, head.map((t) => h('th', null, t)))), h('tbody', null, rows.map((r) => h('tr', null, r.map((c) => h('td', null, c))))));
  function draw(rec) {
    const A = S.A, lv = A.levels, nf = A.noise;
    out.replaceChildren();
    drawStage();
    out.append(
      section('ONDE ET SPECTRE', h('div', { class: 'stack' }, stage, h('p', { class: 'muted', style: { fontSize: '14px' } }, 'Triangles orange = attaques détectées. Le spectrogramme est thermique (noir → violet → rouge → orange → jaune) sur un axe de fréquences logarithmique.'),
        h('div', { class: 'btn-row' }, h('button', { class: 'btn', type: 'button', onclick: () => playRange(0, T()) }, '▶ ÉCOUTER LA PRISE'), h('button', { class: 'btn', type: 'button', onclick: stop }, '■ STOP')), selInfo)),
      section(`ZONES (${S.zones.length})`, zoneList),
      h('div', { class: 'form-grid', style: { '--cols': 2 } },
        section('NIVEAUX', tbl(['Mesure', 'Valeur'], [
          ['Crête', fdb(lv.peakDb)], ['RMS', fdb(lv.rmsDb)], ['Facteur de crête', fdb(lv.crestDb)], ['Échantillons écrêtés', String(lv.clips)], ['Décalage continu', lv.dc.toExponential(1)],
          ['Plancher de bruit', nf.distinct ? fdb(nf.floorDb) : 'non mesurable (signal continu)'], ['Rapport signal/bruit', nf.distinct ? fdb(nf.snrDb) : '—'], ['Platitude spectrale', A.noisiness.flatness == null ? '—' : `${A.noisiness.flatness.toFixed(2)} (0 = tonal, 1 = bruit)`]])),
        section('HAUTEUR', h('div', { class: 'stack' }, tbl(['Mesure', 'Valeur'], [['Fondamentale', A.f0.f0 && A.f0.confidence >= 0.6 ? `${fhz(A.f0.f0)} (confiance ${(A.f0.confidence * 100).toFixed(0)} %)` : '— (aucune hauteur fiable : son bruité ou polyphonique)'], ['Attaques', `${A.transients.length} · ${A.transientsPerSec.toFixed(1)}/s`], ['Durée', fmtDur(A.seconds)], ['Fréquence d’échantillonnage', `${A.sampleRate} Hz`]])))),
      section('HARMONIQUES', A.harmonics.partials.length ? tbl(['N°', 'Fréquence', 'Niveau / fondamental', 'Écart'], A.harmonics.partials.map((p) => [String(p.n), fhz(p.freq), fdb(p.relDb), p.cents == null ? '—' : `${p.cents > 0 ? '+' : ''}${p.cents.toFixed(0)} ct`])) : h('p', { class: 'muted' }, 'Pas de série harmonique mesurable : aucune fondamentale fiable.')),
      section('RÉSONANCES', A.resonances.length ? tbl(['Fréquence', 'Niveau', 'Saillance', 'Nature'], A.resonances.map((r) => [fhz(r.freq), fdb(r.db), fdb(r.prominenceDb), r.harmonic ? 'harmonique' : 'résonance / bruit'])) : h('p', { class: 'muted' }, 'Aucune résonance saillante (> 8 dB au-dessus de la base du spectre).')),
      section('CONSERVER', h('div', { class: 'btn-row' },
        h('button', { class: 'btn btn--solid', type: 'button', onclick: async () => {
          const title = await promptBox({ title: 'SAUVER L’ANALYSE', label: 'TITRE', value: `Forensics — ${rec.name || 'prise'}`, confirmLabel: 'SAUVER' }); if (!title) return;
          const sum = { peakDb: lv.peakDb, rmsDb: lv.rmsDb, f0: A.f0.confidence >= 0.6 ? A.f0.f0 : null, transients: A.transients.length, resonances: A.resonances.map((r) => Math.round(r.freq)) };
          const e = await db.save('experiments', emptyExperiment({ title, type: 'forensics', payload: { blobId: S.blobId, summary: sum } })); toast('Analyse enregistrée dans le journal.', { action: { label: 'OUVRIR', run: () => go(`/lab/x/${e.id}`) } });
        } }, 'SAUVER DANS LE JOURNAL'),
        h('button', { class: 'btn', type: 'button', onclick: () => go(`/lab/noise?zone=${S.blobId}:all`) }, 'ENVOYER TOUTE LA PRISE AU NOISE'))));
    drawSelInfo(); drawZones(); stage.redraw?.();
    requestAnimationFrame(() => stage.__repaint?.());
  }

  sel.addEventListener('change', () => load(sel.value || null));
  const imp = h('button', { class: 'btn btn--sm', type: 'button', onclick: async () => { const f = await pickFile('audio/*,.wav,.mp3,.m4a,.aac,.ogg,.flac,.webm'); if (!f) return; const r = await storeTake(f, { name: f.name.replace(/\.[^.]+$/, ''), meta: { source: 'import' } }); await fillPicker(r.id); load(r.id); } }, 'IMPORTER UN FICHIER');
  await fillPicker(S.blobId);
  const onResize = () => { if (S.data) stage.__repaint?.(); };
  window.addEventListener('resize', onResize);
  const node = h('div', { class: 'stack', style: { gap: '26px' } }, h('div', { class: 'stack', style: { gap: '8px' } }, h('div', { class: 'label' }, 'PRISE'), sel, imp), status, out);
  load(S.blobId);
  return { node, cleanup: () => { stop(); S.ctx?.close?.(); window.removeEventListener('resize', onResize); } };
}
