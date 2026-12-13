// FEEDBACK INSTRUMENT : jouer les résonances du Feedback Lab comme un instrument. Pur (aucun DOM) : l'hôte fournit `call` / `nodeCall`.
// Chaque touche règle la hauteur de la boucle puis l'excite (trigger) ; la boucle sonne tant que son gain la fait vivre, sous le plafond
// et le garde d'emballement du Feedback Lab. STOP la fait chuter sans clic, KILL la vide, l'arrêt d'urgence global coupe tout.
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const INSTRUMENT_SCALES = {
  minor: { label: 'MINEUR', steps: [0, 2, 3, 5, 7, 8, 10] },
  phrygian: { label: 'PHRYGIEN', steps: [0, 1, 3, 5, 7, 8, 10] },
  minorPent: { label: 'PENTA MINEURE', steps: [0, 3, 5, 7, 10] },
  harmonicMinor: { label: 'MINEUR HARMONIQUE', steps: [0, 2, 3, 5, 7, 8, 11] },
  tritone: { label: 'POWER + TRITON', steps: [0, 5, 6, 7, 12 - 0] },
  chromatic: { label: 'CHROMATIQUE', steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
};
export const midiHz = (m, a4 = 440) => a4 * 2 ** ((m - 69) / 12);
export const midiName = (m) => NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);

/** `count` notes de la gamme à partir de rootMidi, bornées à la plage du Feedback Lab (40–2000 Hz). */
export function scaleNotes(rootMidi = 40, scale = 'minor', count = 12, a4 = 440) {
  const steps = (INSTRUMENT_SCALES[scale] || INSTRUMENT_SCALES.minor).steps.filter((s, i, a) => a.indexOf(s) === i), out = [];
  for (let i = 0; out.length < count && i < 80; i++) {
    const m = rootMidi + steps[i % steps.length] + 12 * Math.floor(i / steps.length), hz = midiHz(m, a4);
    if (hz > 2000) break; if (hz >= 40) out.push({ midi: m, hz, name: midiName(m), degree: i % steps.length });
  }
  return out;
}

export const INSTRUMENT_DEFAULTS = { mode: 0, gain: 0.97, tone: 3000, character: 0.45, excite: 0, instab: 0.12, ceiling: -9, freeze: 0, mix: 1 };

/** Cherche (ou crée) le Feedback Lab dédié à l'instrument. `api` = { state(), call(method,...args) }. Renvoie son identifiant. */
export function ensureInstrument(api) {
  const st = api.state(); let fx = st.chain.find((f) => f.type === 'feedbacklab' && f.on) || st.chain.find((f) => f.type === 'feedbacklab');
  if (fx) { if (!fx.on) api.call('setFx', fx.id, { on: true }); return fx.id; }
  return api.call('addFx', 'feedbacklab', { params: { ...INSTRUMENT_DEFAULTS } });
}

/** Joue une note : hauteur → excitation. velocity 0…1. Renvoie la fréquence jouée. */
export function playNote(api, id, hz, velocity = 0.8) {
  const f = Math.max(40, Math.min(2000, hz));
  api.call('setParam', id, 'pitch', f); api.nodeCall(id, 'trigger', Math.max(0.1, Math.min(1, velocity))); return f;
}
export const stopNote = (api, id) => api.nodeCall(id, 'stop');
export const killNote = (api, id) => api.nodeCall(id, 'kill');
