// AUDIO AUTOPSY : transforme une source réelle (prise, zone) en traitement Noise à partir de MESURES, pas de hasard.
// autopsyPlan(analyse) → { chain, notes, tags } ; chaque module appliqué est justifié par la mesure qui l'a décidé.
import { BANDS, bandOfHz } from './spectral.js';

const hzTxt = (f) => (f >= 1000 ? `${(f / 1000).toFixed(2)} kHz` : `${Math.round(f)} Hz`);

/** Masque spectral (BANDS gains 0…2) qui creuse tout sauf les résonances mesurées (isolation) ou les accentue (exaltation). */
export function resonanceMask(resonances, { mode = 'boost' } = {}) {
  const m = new Float32Array(BANDS).fill(mode === 'isolate' ? 0.12 : 1);
  for (const r of resonances) {
    const c = bandOfHz(r.freq);
    for (let b = 0; b < BANDS; b++) { const d = Math.abs(b - c); const k = Math.exp(-(d * d) / 2.2); m[b] = mode === 'isolate' ? Math.max(m[b], k * 1.6) : Math.min(2, m[b] + k * 1.0); }
  }
  return Array.from(m);
}

/**
 * a : sortie de forensicAnalysis(). Renvoie la chaîne à appliquer (format Engine.addFx : { type, params, note }) et un diagnostic lisible.
 * Règles : résonances → filtre résonant/peigne/masque spectral sur ces fréquences exactes ; attaques denses → granulaire/bégaiement ;
 * peu d'attaques et son tonal → gel/drone ; bruit de fond mesuré → injection de bruit à ce niveau ; dynamique forte → saturation.
 */
export function autopsyPlan(a, { intensity = 0.6 } = {}) {
  const notes = [], chain = [], tags = [];
  const f0 = a.f0?.f0 && a.f0.confidence >= 0.6 ? a.f0.f0 : null;
  const tonal = a.noisiness?.flatness != null && a.noisiness.flatness < 0.25;
  const noisy = a.noisiness?.flatness != null && a.noisiness.flatness > 0.5;
  const res = (a.resonances || []).filter((r) => r.freq >= 60 && r.freq <= 9000);
  const tps = a.transientsPerSec ?? 0;
  const I = Math.max(0.1, Math.min(1, intensity));

  notes.push(`Mesuré : ${f0 ? `hauteur ${hzTxt(f0)}` : 'aucune hauteur fiable'} · ${noisy ? 'son bruité' : tonal ? 'son tonal' : 'son mixte'} · ${tps.toFixed(1)} attaque(s)/s · ${res.length} résonance(s).`);

  if (res.length) {
    const top = res.slice(0, 3);
    chain.push({ type: 'spectral', params: { smear: 0.15 * I, blur: 0.1, shift: 0, scramble: 0, tilt: 0, freeze: 0, mix: 0.7 }, mask: resonanceMask(top, { mode: 'boost' }), note: `Masque spectral : exalte exactement ${top.map((r) => hzTxt(r.freq)).join(', ')} (résonances mesurées).` });
    chain.push({ type: 'resonant', params: { cutoff: top[0].freq, res: 8 + 20 * I, drive: 4 + 10 * I, mix: 0.5 }, note: `Filtre résonant calé sur ${hzTxt(top[0].freq)}, la résonance la plus saillante (+${top[0].prominenceDb.toFixed(0)} dB).` });
    if (top[1]) chain.push({ type: 'comb', params: { freq: Math.max(40, Math.min(4000, top[1].freq)), feedback: 0.5 + 0.4 * I, damp: 0.4, mode: 0, mix: 0.35 }, note: `Peigne à ${hzTxt(top[1].freq)} : prolonge la deuxième résonance.` });
    tags.push('résonant');
  }
  if (tps >= 3) { chain.push({ type: 'granulardestroyer', params: { size: Math.max(20, Math.min(200, 600 / tps)), density: Math.min(70, 8 + tps * 4), destroy: 0.3 + 0.5 * I, scatter: 0.4, mix: 0.7 }, note: `${tps.toFixed(1)} attaques/s : grains de ${Math.round(Math.max(20, Math.min(200, 600 / tps)))} ms, au rythme du matériau.` }); tags.push('granulaire'); }
  else if (tps > 0 && tps < 1 && (tonal || f0)) { chain.push({ type: 'freeze', params: { hold: 0.6 + 0.3 * I, size: 700, smear: 0.6, mix: 0.6 }, note: 'Peu d’attaques et son tonal : gel et étirement en nappe.' }); chain.push({ type: 'infinitedecay', params: { decay: 0.7 + 0.25 * I, size: 0.7, damp: 0.5, hold: 0, width: 1, mix: 0.45 }, note: 'Queue infinie pour prolonger la note.' }); tags.push('drone'); }
  if (a.noise?.distinct && a.noise.floorDb != null) { const lvl = Math.max(-60, Math.min(-12, a.noise.floorDb + 6 + 14 * I)); chain.push({ type: 'noiseinject', params: { level: lvl, color: 0.5, follow: 0.4 }, note: `Plancher de bruit mesuré à ${a.noise.floorDb.toFixed(0)} dB : bruit réinjecté à ${lvl.toFixed(0)} dB, comme dans l’enregistrement.` }); tags.push('bruité'); }
  if (a.levels && a.levels.crestDb > 14) { chain.push({ type: 'saturation', params: { drive: 8 + 22 * I, symmetry: 0.2, tone: 6000, level: -6, mix: 1, sag: 0.3 }, note: `Facteur de crête de ${a.levels.crestDb.toFixed(0)} dB : saturation pour écraser la dynamique.` }); tags.push('écrasé'); }
  if (f0 && !res.length) chain.push({ type: 'comb', params: { freq: Math.max(40, Math.min(4000, f0)), feedback: 0.55 + 0.35 * I, damp: 0.4, mode: 0, mix: 0.4 }, note: `Peigne accordé sur la fondamentale ${hzTxt(f0)}.` });
  if (!chain.length) { chain.push({ type: 'saturation', params: { drive: 10 + 20 * I, symmetry: 0, tone: 8000, level: -6, mix: 1, sag: 0.2 }, note: 'Rien de saillant mesuré : saturation seule.' }); }
  return { chain, notes, tags };
}

/** Applique le plan à un Engine : source « sample » + chaîne (masque spectral posé sur le nœud). Renvoie les identifiants créés. */
export function applyPlan(engine, plan, sample) {
  const srcId = engine.addSource('sample', { params: { level: -6 } });
  if (sample) engine.setSample(srcId, sample.L, sample.R || sample.L, true);
  const ids = [];
  for (const st of plan.chain) {
    const id = engine.addFx(st.type, { params: st.params });
    if (st.mask) engine.slot(id)?.node.setMask?.(st.mask);
    ids.push(id);
  }
  return { srcId, fxIds: ids };
}
