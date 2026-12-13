// RIFF LAB › LIVE : accordeur, analyseur, niveaux, hauteur et tempo (seulement quand c'est fiable). Le micro n'est jamais renvoyé aux enceintes.
import { h } from '../lib/dom.js';
import { section, selectEl, field } from '../ui/common.js';
import { openMic, micPermission, MIC_MESSAGES, micSupported } from '../audio/mic.js';
import { listInputs } from '../audio/recorder.js';
import { yin, noteFromFreq, nearestString, OnsetTracker, tempoFromOnsets, peakHold } from '../audio/forensics.js';
import { TUNINGS, tuningMidis, midiName } from '../audio/theory.js';
import { spectrogramView, drawScope } from '../ui/noiseParts.js';

const dbOf = (x) => (x > 1e-6 ? 20 * Math.log10(x) : -120);
const fmtDb = (v) => (v <= -119 ? '−∞' : `${v.toFixed(1)} dB`);

export async function liveTool() {
  const S = { mic: null, raf: 0, hist: [], ph: { value: -120, since: 0 }, rmsHold: -120, clip: 0, tuning: 'standard', a4: 440, onset: new OnsetTracker(), last: performance.now() };
  const status = h('p', { class: 'note', role: 'status' });
  const toggle = h('button', { class: 'btn btn--solid', type: 'button', onclick: () => (S.mic ? stop() : start()) }, 'ACTIVER LE MICRO');
  const devSel = selectEl([['', 'Entrée par défaut']], '', { 'aria-label': 'Entrée audio', onchange: () => { if (S.mic) { stop(); start(); } } });
  const tuneSel = selectEl(TUNINGS.map((t) => [t.id, t.label]), S.tuning, { 'aria-label': 'Accordage', onchange: (e) => { S.tuning = e.target.value; drawStrings(); } });
  const a4Sel = selectEl([['432', 'La = 432 Hz'], ['440', 'La = 440 Hz'], ['442', 'La = 442 Hz']], '440', { 'aria-label': 'Diapason', onchange: (e) => { S.a4 = Number(e.target.value); } });

  const noteEl = h('div', { class: 'live-note display', 'aria-live': 'off' }, '—');
  const freqEl = h('div', { class: 'live-freq mono' }, '— Hz');
  const centsEl = h('div', { class: 'live-cents mono' }, '');
  const needle = h('div', { class: 'live-needle' }), gauge = h('div', { class: 'live-gauge', role: 'img', 'aria-label': 'Écart en cents' }, h('i', { class: 'live-gauge__mid' }), needle);
  const strings = h('div', { class: 'live-strings' });
  const drawStrings = () => { strings.replaceChildren(...tuningMidis(S.tuning).map((m, i) => h('span', { class: 'live-str', 'data-i': String(i) }, midiName(m)))); };
  drawStrings();

  const spg = spectrogramView({ height: 220 }); spg.clear();
  const scope = h('canvas', { class: 'nz-cv nz-cv--scope', height: 90, 'aria-label': 'Forme d’onde en direct' });
  const peakEl = h('span', { class: 'mono' }, '−∞'), rmsEl = h('span', { class: 'mono' }, '−∞'), holdEl = h('span', { class: 'mono' }, '−∞'), clipEl = h('span', { class: 'mono' }, 'non');
  const bar = h('div', { class: 'live-bar' }, h('i', { class: 'live-bar__rms' }), h('i', { class: 'live-bar__peak' }));
  const peakFreq = h('span', { class: 'mono' }, '—'), tempoEl = h('span', { class: 'mono' }, '—');

  async function refreshDevices() {
    const ins = await listInputs(); const cur = devSel.value;
    devSel.replaceChildren(...[['', 'Entrée par défaut'], ...ins.map((d) => [d.id, d.label])].map(([v, l]) => h('option', { value: v }, l))); devSel.value = ins.some((d) => d.id === cur) ? cur : '';
  }
  async function start() {
    if (!micSupported()) { status.textContent = MIC_MESSAGES.unsupported; return; }
    toggle.disabled = true; status.textContent = 'Demande d’accès au micro…';
    try {
      S.mic = await openMic({ deviceId: devSel.value || null });
      status.textContent = ''; toggle.textContent = 'ARRÊTER LE MICRO'; toggle.setAttribute('aria-pressed', 'true');
      S.mic.stream.getAudioTracks()[0]?.addEventListener('ended', () => { if (S.mic) { stop(); status.textContent = 'L’entrée audio a été déconnectée.'; } });
      await refreshDevices(); S.hist = []; S.onset.reset(); S.ph = { value: -120, since: 0 }; S.clip = 0; spg.clear(); S.last = performance.now(); loop();
    } catch (e) { S.mic = null; status.textContent = e.message; toggle.textContent = 'RÉESSAYER'; } finally { toggle.disabled = false; }
  }
  function stop() {
    cancelAnimationFrame(S.raf); S.raf = 0; S.mic?.stop(); S.mic = null; toggle.textContent = 'ACTIVER LE MICRO'; toggle.setAttribute('aria-pressed', 'false');
    noteEl.textContent = '—'; freqEl.textContent = '— Hz'; centsEl.textContent = ''; needle.style.left = '50%'; needle.className = 'live-needle';
    strings.querySelectorAll('.live-str').forEach((s) => s.classList.remove('is-near'));
  }
  function loop() {
    const m = S.mic; if (!m) return;
    const now = performance.now(), dt = Math.min(0.2, (now - S.last) / 1000); S.last = now;
    const an = m.analyser, n = an.fftSize, buf = new Float32Array(n); an.getFloatTimeDomainData(buf);
    let pk = 0, sq = 0; for (let i = 0; i < n; i++) { const v = buf[i], a = Math.abs(v); if (a > pk) pk = a; sq += v * v; }
    const rms = Math.sqrt(sq / n), pkDb = dbOf(pk), rmsDb = dbOf(rms);
    S.ph = peakHold(S.ph, pkDb, dt); if (pk >= 0.99) S.clip = now;
    peakEl.textContent = fmtDb(pkDb); rmsEl.textContent = fmtDb(rmsDb); holdEl.textContent = fmtDb(S.ph.value); clipEl.textContent = now - S.clip < 3000 ? 'OUI' : 'non'; clipEl.classList.toggle('is-hot', now - S.clip < 3000);
    bar.firstChild.style.width = `${Math.max(0, Math.min(100, ((rmsDb + 90) / 90) * 100))}%`; bar.lastChild.style.left = `${Math.max(0, Math.min(100, ((S.ph.value + 90) / 90) * 100))}%`;
    // hauteur : seulement si fiable (confiance et niveau suffisants), médiane des 5 dernières mesures pour la stabilité
    let f = null;
    if (rmsDb > -52) { const r = yin(buf, m.sampleRate, { fMin: 40, fMax: 1000 }); if (r.f0 && r.confidence >= 0.85) f = r.f0; }
    S.hist.push(f); if (S.hist.length > 5) S.hist.shift();
    const ok = S.hist.filter((x) => x).sort((a, b) => a - b);
    const fm = ok.length >= 3 ? ok[Math.floor(ok.length / 2)] : null;
    const ns = fm ? noteFromFreq(fm, S.a4) : null, tg = fm ? nearestString(tuningMidis(S.tuning), fm, S.a4) : null;
    if (ns && tg) {
      const cents = tg.cents, ok2 = Math.abs(cents) <= 5;
      noteEl.textContent = midiName(tg.midi); freqEl.textContent = `${fm.toFixed(1)} Hz`; centsEl.textContent = `${cents > 0 ? '+' : ''}${cents.toFixed(0)} ct · ${ok2 ? 'JUSTE' : cents > 0 ? 'TROP HAUT' : 'TROP BAS'}`;
      needle.style.left = `${50 + Math.max(-50, Math.min(50, cents)) }%`; needle.className = `live-needle${ok2 ? ' is-ok' : ''}`;
      strings.querySelectorAll('.live-str').forEach((s) => s.classList.toggle('is-near', Number(s.dataset.i) === tg.index));
    } else if (ok.length === 0) { freqEl.textContent = '— Hz'; centsEl.textContent = rmsDb > -52 ? 'hauteur non fiable' : ''; }
    // tempo : attaques sur le niveau RMS, estimé seulement si régulier
    if (S.onset.push(rms, now / 1000)) { const t = tempoFromOnsets(S.onset.times); tempoEl.textContent = t.bpm ? `${t.bpm.toFixed(0)} BPM (confiance ${(t.confidence * 100).toFixed(0)} %)` : `— (${S.onset.times.length} attaque${S.onset.times.length > 1 ? 's' : ''}, pas assez régulier)`; }
    // fréquence dominante du spectre
    const fr = new Float32Array(an.frequencyBinCount); an.getFloatFrequencyData(fr); let bi = 3, bv = -999; for (let i = 3; i < fr.length; i++) if (fr[i] > bv) { bv = fr[i]; bi = i; }
    peakFreq.textContent = bv > -80 ? `${(bi * m.sampleRate / n).toFixed(0)} Hz (${bv.toFixed(0)} dB)` : '—';
    spg.step(an, m.sampleRate); drawScope(scope, an);
    S.raf = requestAnimationFrame(loop);
  }

  (async () => { const p = await micPermission(); if (p === 'denied') status.textContent = MIC_MESSAGES.denied; else if (p === 'granted') refreshDevices(); })();
  const node = h('div', { class: 'stack', style: { gap: '26px' }, id: 'live' },
    h('div', { class: 'btn-row' }, toggle, devSel), status,
    section('ACCORDEUR', h('div', { class: 'stack' }, h('div', { class: 'form-grid', style: { '--cols': 2 } }, field('ACCORDAGE', tuneSel), field('DIAPASON', a4Sel)),
      h('div', { class: 'live-tuner' }, noteEl, freqEl, gauge, centsEl, strings),
      h('p', { class: 'muted', style: { fontSize: '14px' } }, 'La hauteur n’est affichée que lorsqu’elle est fiable : sur un accord ou un son très saturé, le tiret est normal. Joue une corde à vide.'))),
    section('ANALYSEUR', h('div', { class: 'stack' }, spg, h('p', null, 'Composante dominante : ', peakFreq))),
    section('NIVEAUX', h('div', { class: 'stack' }, bar, h('div', { class: 'live-levels' }, h('span', null, 'CRÊTE ', peakEl), h('span', null, 'RMS ', rmsEl), h('span', null, 'MAINTIEN ', holdEl), h('span', null, 'ÉCRÊTAGE ', clipEl)), scope)),
    section('TEMPO', h('div', { class: 'stack' }, h('p', null, 'Estimation : ', tempoEl), h('p', { class: 'muted', style: { fontSize: '14px' } }, 'Joue régulièrement quelques secondes (riff ou métronome). Aucun tempo n’est affiché tant que les attaques ne sont pas régulières.'))));
  return { node, cleanup: stop };
}
