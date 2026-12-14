// Chaîne de guitare électrique pour l'écoute des riffs (module PUR : Node et navigateur, rendu hors ligne).
// Modélisée sur le pédalier réel de MonastR (photos du groupe) : ProCo RAT, Electro-Harmonix Big Muff Pi, Death By Audio Fuzz War,
// délai analogique MXR Carbon Copy, ampli à lampes, guitare à double bobinage.
// Signal : cordes (Karplus-Strong électrique) → pédales → préampli → baffle → délai analogique → réverbe de pièce. Les étages saturés sont suréchantillonnés ×2 (moins de crépitement numérique).
// Ce n'est pas une copie circuit par circuit : chaque pédale reproduit ce qui la caractérise à l'oreille (courbe d'égalisation,
// type d'écrêtage, gain), réglé pour du crust / sludge / doom / post-metal accordé bas.

// ---------- filtres ----------
/** Biquad RBJ (Audio EQ Cookbook), traitement en place. type : lp, hp, peak, lowshelf, highshelf. */
export function biquad(buf, sr, type, f, { q = 0.707, db = 0 } = {}) {
  const A = 10 ** (db / 40), w = (2 * Math.PI * Math.min(f, sr * 0.45)) / sr, cs = Math.cos(w), sn = Math.sin(w), al = sn / (2 * q);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'lp') { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
  else if (type === 'hp') { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
  else if (type === 'peak') { b0 = 1 + al * A; b1 = -2 * cs; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cs; a2 = 1 - al / A; }
  else {
    const s = 2 * Math.sqrt(A) * al, lo = type === 'lowshelf';
    b0 = A * ((A + 1) + (lo ? -1 : 1) * (A - 1) * cs + s);
    b1 = (lo ? 2 : -2) * A * ((A - 1) + (lo ? -1 : 1) * (A + 1) * cs);
    b2 = A * ((A + 1) + (lo ? -1 : 1) * (A - 1) * cs - s);
    a0 = (A + 1) + (lo ? 1 : -1) * (A - 1) * cs + s;
    a1 = (lo ? -2 : 2) * ((A - 1) + (lo ? 1 : -1) * (A + 1) * cs);
    a2 = (A + 1) + (lo ? 1 : -1) * (A - 1) * cs - s;
  }
  b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i], y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y; buf[i] = y;
  }
  return buf;
}
const onePole = (buf, sr, f, high = false) => {
  const a = Math.exp((-2 * Math.PI * f) / sr);
  let y = 0, xp = 0;
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i];
    if (high) { y = a * (y + x - xp); xp = x; buf[i] = y; } else { y = (1 - a) * x + a * y; buf[i] = y; }
  }
  return buf;
};

// ---------- suréchantillonnage ×2 (FIR demi-bande, fenêtre de Blackman) ----------
const HB = (() => {
  const n = 31, c = (n - 1) / 2, h = new Float64Array(n);
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = i - c, sinc = x === 0 ? 0.5 : Math.sin(Math.PI * 0.5 * x) / (Math.PI * x);
    const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)) + 0.08 * Math.cos((4 * Math.PI * i) / (n - 1));
    h[i] = sinc * w; s += h[i];
  }
  for (let i = 0; i < n; i++) h[i] /= s;
  return h;
})();
// Demi-bande : en dehors du centre (0,5), seuls les coefficients d'indice impair sont non nuls.
const C0 = HB[(HB.length - 1) / 2];
const ODD = [...HB].map((v, k) => [k - (HB.length - 1) / 2, v]).filter(([o, v]) => o % 2 !== 0 && Math.abs(v) > 1e-9);
const OFF = Int32Array.from(ODD.map(([o]) => o)), COEF = Float64Array.from(ODD.map(([, v]) => v));
/** Applique fn (échantillon → échantillon) à 2× la fréquence d'échantillonnage (polyphase : on ne calcule que ce qui n'est pas nul). */
function oversampled(buf, fn) {
  const n = buf.length, u = new Float32Array(2 * n), K = OFF.length;
  for (let i = 0; i < n; i++) {
    u[2 * i] = fn(2 * C0 * buf[i]);                         // position paire : seul le centre touche un échantillon non nul
    let acc = 0;                                             // position impaire : les coefficients impairs tombent sur les échantillons pairs
    for (let k = 0; k < K; k++) { const j = 2 * i + 1 + OFF[k]; if (j >= 0 && j < 2 * n) acc += COEF[k] * 2 * buf[j >> 1]; }
    u[2 * i + 1] = fn(acc);
  }
  for (let i = 0; i < n; i++) {
    const c = 2 * i;
    let acc = C0 * u[c];
    for (let k = 0; k < K; k++) { const j = c + OFF[k]; if (j >= 0 && j < 2 * n) acc += COEF[k] * u[j]; }
    buf[i] = acc;
  }
  return buf;
}

// ---------- écrêtages ----------
const softClip = (x) => Math.tanh(x);                                     // diodes dans la contre-réaction (fuzz, ampli)
const diodeClip = (x) => x / Math.pow(1 + Math.pow(Math.abs(x), 2.5), 0.4); // diodes à la masse : genou plus dur (RAT)
const asym = (x) => (x >= 0 ? Math.tanh(x) : Math.tanh(0.8 * x) / 0.8);    // légère asymétrie : harmoniques paires (lampe)

// ---------- pédales ----------
/** Distorsion type RAT : gain d'ampli-op à bande limitée, écrêtage par diodes à la masse, filtre passe-bas. */
function rat(buf, sr, { dist = 0.65, filter = 0.5 } = {}) {
  onePole(buf, sr, 110, true);
  const g = 10 + dist * 600;
  onePole(buf, sr, Math.max(1800, 260000 / g));     // l'ampli-op perd ses aigus quand le gain monte
  oversampled(buf, (x) => diodeClip(g * x));
  onePole(buf, sr, 7000 - filter * 5500);            // FILTER : tourné à droite = plus sombre
  return buf;
}
/** Fuzz type Big Muff : deux étages d'écrêtage doux en cascade, puis tone stack qui creuse les médiums. */
function muff(buf, sr, { sustain = 0.8, tone = 0.45 } = {}) {
  onePole(buf, sr, 140, true);
  const g = 8 + sustain * 60;
  oversampled(buf, (x) => softClip(g * x));
  onePole(buf, sr, 4800); onePole(buf, sr, 55, true);
  oversampled(buf, (x) => softClip(18 * x));
  onePole(buf, sr, 5200);
  const lp = onePole(Float32Array.from(buf), sr, 650), hp = onePole(Float32Array.from(buf), sr, 1500, true);
  for (let i = 0; i < buf.length; i++) buf[i] = (1 - tone) * lp[i] + tone * 1.6 * hp[i];
  return buf;
}
/** Fuzz type Death By Audio Fuzz War : gain énorme, écrêtage dur en deux étages, tonalité qui bascule du grave au tranchant. */
function fuzzWar(buf, sr, { fuzz = 0.85, tone = 0.4 } = {}) {
  onePole(buf, sr, 130, true);
  const g = 20 + fuzz * 120;
  oversampled(buf, (x) => diodeClip(g * x));
  onePole(buf, sr, 5500); onePole(buf, sr, 55, true);
  oversampled(buf, (x) => diodeClip(6 * x));
  const lp = onePole(Float32Array.from(buf), sr, 900), hp = onePole(Float32Array.from(buf), sr, 900, true);
  for (let i = 0; i < buf.length; i++) buf[i] = (1 - tone) * lp[i] * 1.3 + tone * hp[i] * 1.2;
  return buf;
}
/** Préampli + étage de puissance : léger écrêtage asymétrique et tassement (sag). */
function amp(buf, sr, { gain = 1.6, bass = 2, mid = -2, treble = 1.5 } = {}) {
  biquad(buf, sr, 'lowshelf', 160, { db: bass });
  biquad(buf, sr, 'peak', 750, { q: 0.7, db: mid });
  biquad(buf, sr, 'highshelf', 2200, { db: treble + 3 });
  let env = 0;
  const att = Math.exp(-1 / (sr * 0.004)), rel = Math.exp(-1 / (sr * 0.12));
  for (let i = 0; i < buf.length; i++) {
    const a = Math.abs(buf[i]); env = a > env ? att * env + (1 - att) * a : rel * env + (1 - rel) * a;
    const sag = 1 / (1 + 0.6 * env);
    buf[i] = asym(gain * buf[i] * sag);
  }
  return buf;
}
/** Baffle 4×12 (haut-parleurs type V30) : résonance grave, creux bas-médium, présence, coupure raide au-delà de 5 kHz. */
function cab(buf, sr) {
  biquad(buf, sr, 'hp', 68, { q: 0.8 });
  biquad(buf, sr, 'peak', 110, { q: 0.9, db: 3 });
  biquad(buf, sr, 'peak', 420, { q: 1.0, db: -3 });
  biquad(buf, sr, 'peak', 1700, { q: 0.9, db: 4 });
  biquad(buf, sr, 'peak', 3000, { q: 1.4, db: 3 });
  biquad(buf, sr, 'lp', 5200, { q: 0.75 });
  biquad(buf, sr, 'lp', 5600, { q: 0.6 });
  biquad(buf, sr, 'highshelf', 7500, { db: -8 });
  return buf;
}
/** Délai analogique type MXR Carbon Copy (BBD, 600 ms max) : répétitions de plus en plus sombres, léger flottement. */
function analogDelay(buf, sr, { time = 0.38, feedback = 0.32, mix = 0.15 } = {}) {
  if (mix <= 0) return buf;
  const n = Math.ceil(sr * (time + 0.01)) + 2, line = new Float32Array(n);
  let w = 0, lp = 0;
  const a = Math.exp((-2 * Math.PI * 2300) / sr);
  for (let i = 0; i < buf.length; i++) {
    const mod = 0.0015 * Math.sin((2 * Math.PI * 0.45 * i) / sr);
    const dpos = w - (time + mod) * sr;
    const r = ((dpos % n) + n) % n, ri = Math.floor(r), fr = r - ri;
    const d = line[ri] * (1 - fr) + line[(ri + 1) % n] * fr;
    lp = (1 - a) * d + a * lp;
    line[w] = buf[i] + feedback * Math.tanh(lp);
    buf[i] += mix * lp;
    if (++w >= n) w = 0;
  }
  return buf;
}
/** Réverbe (Schroeder–Moorer, type Freeverb, mono) : 8 filtres en peigne amortis + 4 passe-tout. */
function reverb(buf, sr, { size = 0.8, damp = 0.45, mix = 0.18 } = {}) {
  if (mix <= 0) return buf;
  const k = sr / 44100;
  const combs = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617].map((l) => ({ b: new Float32Array(Math.round(l * k)), i: 0, f: 0 }));
  const aps = [556, 441, 341, 225].map((l) => ({ b: new Float32Array(Math.round(l * k)), i: 0 }));
  const fb = 0.7 + 0.28 * size;
  for (let n = 0; n < buf.length; n++) {
    const x = buf[n] * 0.015;
    let y = 0;
    for (const c of combs) {
      const o = c.b[c.i]; c.f = o * (1 - damp) + c.f * damp; c.b[c.i] = x + c.f * fb; if (++c.i >= c.b.length) c.i = 0; y += o;
    }
    for (const a of aps) { const o = a.b[a.i]; a.b[a.i] = y + o * 0.5; y = o - y; if (++a.i >= a.b.length) a.i = 0; }
    buf[n] += mix * y * 3;
  }
  return buf;
}

// ---------- réglages ----------
// Une chaîne par style, construite avec SES pédales : RAT (crust), Big Muff (sludge), Fuzz War (doom), Big Muff + Carbon Copy (post-metal).
// Ampli à lampes réglé avec de la réserve (les pédales font la saturation), baffle 4×12, pièce de répétition.
export const RIGS = {
  crust: { label: 'RAT', chain: [['rat', { dist: 0.62, filter: 0.4 }]], amp: { gain: 1.4, bass: 1, mid: 1.5, treble: 1.5 }, delay: { mix: 0 }, reverb: { size: 0.55, mix: 0.1 } },
  sludge: { label: 'BIG MUFF', chain: [['muff', { sustain: 0.78, tone: 0.52 }]], amp: { gain: 1.5, bass: 1.5, mid: 0.5, treble: 1 }, delay: { mix: 0 }, reverb: { size: 0.7, mix: 0.13 } },
  doom: { label: 'FUZZ WAR', chain: [['fuzzWar', { fuzz: 0.85, tone: 0.45 }]], amp: { gain: 1.5, bass: 2, mid: 0, treble: 0.5 }, delay: { time: 0.45, feedback: 0.3, mix: 0.1 }, reverb: { size: 0.85, mix: 0.2 } },
  postmetal: { label: 'BIG MUFF + CARBON COPY', chain: [['muff', { sustain: 0.6, tone: 0.55 }]], amp: { gain: 1.4, bass: 1, mid: 1, treble: 1.5 }, delay: { time: 0.42, feedback: 0.4, mix: 0.2 }, reverb: { size: 0.92, mix: 0.26 } },
  crunch: { label: 'AMPLI SEUL', chain: [], amp: { gain: 3.2, bass: 1, mid: 1, treble: 1 }, delay: { mix: 0 }, reverb: { size: 0.5, mix: 0.08 } },
};
const PEDALS = { rat, muff, fuzzWar };

/** Fait passer un signal de cordes (mono, ≈ ±1) dans la chaîne. Retourne un nouveau Float32Array normalisé au niveau demandé. */
export function guitarRig(input, sr, rig = 'sludge', { level = 0.85 } = {}) {
  const R = typeof rig === 'string' ? RIGS[rig] || RIGS.sludge : rig;
  const buf = Float32Array.from(input);
  let peak = 0;
  for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i]));
  if (peak > 0) for (let i = 0; i < buf.length; i++) buf[i] *= 0.5 / peak; // niveau d'entrée constant : le grain ne dépend pas du nombre de cordes
  // micro double bobinage + câble : résonance vers 3 kHz, léger allègement des graves avant les pédales
  biquad(buf, sr, 'peak', 3000, { q: 1.2, db: 6 });
  biquad(buf, sr, 'lowshelf', 200, { db: -4 });
  for (const [id, p] of R.chain) PEDALS[id]?.(buf, sr, p);
  amp(buf, sr, R.amp);
  cab(buf, sr);
  analogDelay(buf, sr, R.delay);
  reverb(buf, sr, R.reverb);
  peak = 0;
  for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i]));
  if (peak > 0) { const g = level / peak; for (let i = 0; i < buf.length; i++) buf[i] *= g; }
  return buf;
}
