// Forme d'onde (canvas) à partir d'enveloppes 0..255 + lecteur audio complet.
import { h } from '../lib/dom.js';
import { fmtDur } from '../lib/dom.js';
import { getBlobRec } from '../lib/db.js';
import { peaksOf, decodeToMono } from '../audio/analysis.js';

const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

/** Dessine l'enveloppe en barres pleines (gravure) + curseur. progress: 0..1 | null, markers: [{t0,t1}] (0..1) */
export function drawWave(canvas, peaks, { progress = null, markers = [], loop = null } = {}) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 300, hgt = canvas.clientHeight || 100;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hgt * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(hgt * dpr); }
  const c = canvas.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, w, hgt);
  const ivoire = css('--ivoire'), cendre = css('--cendre'), blanc = css('--blanc'), rose = css('--rose') || '#F396C0', grille = css('--anthracite') || '#24221F';
  const mid = hgt / 2;
  // grille discrète (#24221F) : quarts de hauteur et dixièmes de durée
  c.fillStyle = grille;
  for (const k of [0.25, 0.75]) c.fillRect(0, Math.round(hgt * k), w, 1);
  for (let i = 1; i < 10; i++) c.fillRect(Math.round((w * i) / 10), 0, 1, hgt);
  if (loop) { c.fillStyle = cendre; c.globalAlpha = 0.35; c.fillRect(loop[0] * w, 0, (loop[1] - loop[0]) * w, hgt); c.globalAlpha = 1; }
  if (!peaks?.length) { c.fillStyle = cendre; c.fillRect(0, mid - 0.5, w, 1); return; }
  const bars = Math.max(1, Math.floor(w / 3));
  for (let i = 0; i < bars; i++) {
    const a = Math.floor((i / bars) * peaks.length), b = Math.max(a + 1, Math.floor(((i + 1) / bars) * peaks.length));
    let m = 0;
    for (let k = a; k < b; k++) m = Math.max(m, peaks[k]);
    const bh = Math.max(2, (m / 255) * (hgt - 8));
    const x = (i / bars) * w;
    c.fillStyle = progress != null && x / w <= progress ? blanc : ivoire;
    if (m >= 252) c.fillStyle = blanc;
    c.fillRect(x, mid - bh / 2, 2, bh);
  }
  c.fillStyle = cendre;
  c.fillRect(0, mid - 0.5, w, 1);
  for (const mk of markers) { c.fillStyle = blanc; c.fillRect(mk * w, 0, 2, hgt); }
  if (progress != null) { c.fillStyle = rose; c.fillRect(Math.round(progress * w), 0, 1, hgt); c.fillStyle = blanc; c.fillRect(Math.round(progress * w) - 1, 0, 3, 3); }
}

/** Calcule (une fois) et mémorise l'enveloppe d'un blob audio. */
export async function ensurePeaks(rec) {
  if (rec.peaks?.length) return rec.peaks;
  const { data, duration } = await decodeToMono(rec.blob, { maxSeconds: 3600 });
  const { patch } = await import('../lib/db.js');
  const peaks = peaksOf(data, 600);
  await patch('blobs', rec.id, { peaks, duration: rec.duration || duration });
  return peaks;
}

const players = new Set();
export function stopAllPlayers() { players.forEach((p) => p.pause()); }

/**
 * Lecteur d'une prise stockée (blobId). Lecture, déplacement, boucle A-B, vitesse (hauteur conservée).
 * onAnalyse optionnel : ajoute un bouton « ANALYSER ».
 */
export function audioPlayer(blobId, { small = false, onAnalyse, label } = {}) {
  const canvas = h('canvas', { 'aria-label': 'Forme d’onde' });
  const wave = h('div', { class: `wave${small ? ' wave--small' : ''}` }, canvas);
  const time = h('span', { class: 'player__time' }, '--:-- / --:--');
  const playBtn = h('button', { class: 'btn btn--sm', type: 'button', 'aria-label': 'Lecture' }, '▶ LIRE');
  const speed = h('select', { 'aria-label': 'Vitesse', style: { width: 'auto', minHeight: '38px', fontSize: '15px' } },
    [0.5, 0.75, 1, 1.25].map((v) => h('option', { value: v }, `×${v}`)));
  speed.value = '1';
  const loopBtn = h('button', { class: 'btn btn--sm', type: 'button', 'aria-pressed': 'false' }, '⟲ BOUCLE A-B');
  const root = h('div', { class: 'player' }, label ? h('div', { class: 'kicker' }, label) : '', wave,
    h('div', { class: 'player__bar' }, playBtn, small ? '' : speed, small ? '' : loopBtn, onAnalyse ? h('button', { class: 'btn btn--sm', type: 'button', onclick: () => onAnalyse(blobId) }, 'ANALYSER') : '', time));

  const audio = new Audio();
  audio.preservesPitch = true; audio.webkitPreservesPitch = true;
  let url = null, peaks = [], loop = null, loopPts = [], raf = 0;
  const api = { audio, pause: () => audio.pause() };
  players.add(api);
  root.audio = audio;

  const dur = () => (isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0);
  const redraw = () => {
    const d = dur();
    drawWave(canvas, peaks, { progress: d ? audio.currentTime / d : null, loop, markers: loopPts });
    time.textContent = `${fmtDur(audio.currentTime)} / ${fmtDur(d || fallbackDur)}`;
    if (loop && d && audio.currentTime >= loop[1] * d) audio.currentTime = loop[0] * d;
  };
  const tick = () => { redraw(); if (!audio.paused) raf = requestAnimationFrame(tick); };
  let fallbackDur = 0;

  getBlobRec(blobId).then(async (rec) => {
    if (!rec?.blob) { time.textContent = 'FICHIER INTROUVABLE'; return; }
    fallbackDur = rec.duration || 0;
    url = URL.createObjectURL(rec.blob);
    audio.src = url;
    peaks = rec.peaks || [];
    redraw();
    if (!peaks.length) { try { peaks = await ensurePeaks(rec); redraw(); } catch { /* format non décodable : lecture seule */ } }
  });

  playBtn.onclick = async () => {
    if (audio.paused) { stopAllPlayers(); try { await audio.play(); } catch (e) { time.textContent = 'LECTURE IMPOSSIBLE'; } } else audio.pause();
  };
  audio.onplay = () => { playBtn.textContent = '❚❚ PAUSE'; playBtn.setAttribute('aria-label', 'Pause'); cancelAnimationFrame(raf); tick(); };
  audio.onpause = () => { playBtn.textContent = '▶ LIRE'; playBtn.setAttribute('aria-label', 'Lecture'); redraw(); };
  audio.onended = () => { audio.currentTime = 0; };
  audio.onloadedmetadata = redraw;
  audio.ontimeupdate = () => { if (audio.paused) redraw(); };
  speed.onchange = () => { audio.playbackRate = Number(speed.value); };

  const seek = (e) => {
    const r = canvas.getBoundingClientRect();
    const t = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    if (loopBtn.getAttribute('aria-pressed') === 'true' && loopPts.length < 2) {
      loopPts.push(t);
      if (loopPts.length === 2) { loopPts.sort((a, b) => a - b); loop = [loopPts[0], loopPts[1]]; loopBtn.textContent = '⟲ BOUCLE ACTIVE'; }
      redraw(); return;
    }
    if (dur()) audio.currentTime = t * dur();
    redraw();
  };
  canvas.addEventListener('pointerdown', seek);
  loopBtn.onclick = () => {
    const on = loopBtn.getAttribute('aria-pressed') !== 'true';
    loopBtn.setAttribute('aria-pressed', String(on));
    loop = null; loopPts = [];
    loopBtn.textContent = on ? '⟲ CLIQUE 2 POINTS' : '⟲ BOUCLE A-B';
    redraw();
  };

  const ro = new ResizeObserver(redraw);
  ro.observe(canvas);
  const mo = new MutationObserver(() => {
    if (!root.isConnected) { audio.pause(); cancelAnimationFrame(raf); if (url) URL.revokeObjectURL(url); players.delete(api); ro.disconnect(); mo.disconnect(); }
  });
  queueMicrotask(() => mo.observe(document.body, { childList: true, subtree: true }));
  return root;
}
