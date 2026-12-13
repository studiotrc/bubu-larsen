// 16 sources sonores du moteur de sound design de BUBU LARSEN (bruits, tonales, textures).
// JavaScript pur, aucun DOM / Web Audio : s'exécute à l'identique dans Node (tests, rendu hors ligne) et dans l'AudioWorklet.
// Contrat : docs/ENGINE-CONTRACT.md. Chaque source écrit en stéréo (ÉCRASE outL/outR), démarre immédiatement, boucle à l'infini,
// niveau par défaut ≈ −18…−12 dBFS RMS. Aucune allocation dans process(), PRNG déterministe (rng(seed)), jamais de NaN/Inf.
//
// Architecture commune (classe Base) :
//  - les paramètres continus sont lissés à cadence de contrôle (tous les CTL = 16 échantillons, constante de temps ≥ 12 ms) ;
//  - chaque source implémente ctl() (recalcul des coefficients) et run() (boucle audio par échantillon) ;
//  - le niveau (`level`, dB RMS visé) et la largeur stéréo (`width`) sont communs ; la sortie passe par un limiteur doux (±3,5)
//    qui laisse intact tout ce qui est sous ±1 : dernier rempart, jamais un effet audible aux réglages normaux.
import { TAU, clamp, dbToLin, midiToHz, rng, gauss, safe, Smooth, Biquad, OnePole, DCBlock, DelayLine, P, PCHOICE, PBOOL, Params } from './core.js';

const CTL = 16; // période de contrôle en échantillons

// ---------- utilitaires internes ----------
/** Limiteur doux : identité sous ±1, saturation douce vers ±3,5 (dérivée continue en ±1). NaN → 0, ±Inf → borne. */
const lim = (x) => {
  const a = x < 0 ? -x : x;
  if (a <= 1) return x;
  if (a !== a) return 0;
  const t = ((a > 1e4 ? 1e4 : a) - 1) * 0.4;
  const y = 1 + 2.5 * t / (1 + t);
  return x < 0 ? -y : y;
};
/** Mélangeur d'entier 32 bits (graine → graine bien dispersée pour xorshift). */
const mix32 = (x) => {
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b); x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35); return (x ^ (x >>> 16)) >>> 0;
};
/** Correction PolyBLEP (discontinuité de saut) : t = phase [0,1), dt = incrément de phase. */
const blep = (t, dt) => {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
};
/** Bruit lent interpolé (lissé en S) entre valeurs aléatoires de [−1, 1], `hz` nouvelles valeurs par seconde. */
class SlowRand {
  constructor(r, sr, hz) { this.r = r; this.sr = sr; this.ph = r(); this.a = r() * 2 - 1; this.b = r() * 2 - 1; this.inc = hz / sr; }
  setHz(hz) { this.inc = hz / this.sr; }
  next() {
    this.ph += this.inc;
    if (this.ph >= 1) { this.ph -= Math.floor(this.ph); this.a = this.b; this.b = this.r() * 2 - 1; }
    const t = this.ph, s = t * t * (3 - 2 * t);
    return this.a + (this.b - this.a) * s;
  }
}

// ---------- intégration numérique du gain en variance d'un filtre (normalisation du niveau) ----------
const GRIDS = new Map();
/** Grille logarithmique 0,1 Hz → Nyquist : cos(ω) et poids de trapèze normalisés (somme = 1 pour un filtre unité). */
function gridFor(sr) {
  let g = GRIDS.get(sr);
  if (g) return g;
  const n = 360, f0 = 0.1, f1 = sr * 0.5, fr = new Float64Array(n), c = new Float64Array(n), w = new Float64Array(n);
  for (let i = 0; i < n; i++) { fr[i] = f0 * (f1 / f0) ** (i / (n - 1)); c[i] = Math.cos(TAU * fr[i] / sr); }
  for (let i = 0; i < n; i++) {
    const lo = i === 0 ? 0 : (fr[i] + fr[i - 1]) / 2, hi = i === n - 1 ? f1 : (fr[i] + fr[i + 1]) / 2;
    w[i] = (hi - lo) / f1;
  }
  g = { n, c, w }; GRIDS.set(sr, g); return g;
}
/** Variance de sortie pour un bruit blanc de variance 1 passé dans un filtre dont |H|² = fn(cos ω). */
function varGain(sr, fn) { const g = gridFor(sr); let s = 0; for (let i = 0; i < g.n; i++) s += g.w[i] * fn(g.c[i]); return s; }

// ---------- classe de base ----------
class Base {
  constructor(sr, seed, defs, tag) {
    this.sr = sr; this.defs = defs; this.M = new Params(defs); this.p = this.M.p;
    this.rand = rng(mix32((seed >>> 0) + Math.imul(tag, 0x9e3779b1)) || 1);
    this.ids = []; this.sm = []; this.smIdx = Object.create(null); this.v = {};
    const csr = sr / CTL;
    for (const d of defs) {
      if (d.curve !== 'lin' && d.curve !== 'exp') continue;
      this.smIdx[d.id] = this.sm.length; this.ids.push(d.id); this.v[d.id] = d.def;
      this.sm.push(new Smooth(d.def, csr, d.ms || 24));
    }
    this.cnt = 0; this.fresh = true; this.g = 0; this.dg = 0; this.norm = 1; this.normT = 1; this.wc = 1; this.ws = 0;
    this.tail = 0;
  }
  /** Valeur en unités naturelles, bornée par coerce ; bon marché (aucun calcul lourd ici hormis onSet). */
  set(id, value) {
    if (!this.M.set(id, value)) return;
    const k = this.smIdx[id];
    if (k !== undefined) this.sm[k].set(this.p[id]);
    this.onSet(id);
  }
  onSet() {}
  ctl() {}
  init() {}
  clear() {}
  viz() { return null; }
  reset() { this.cnt = 0; this.fresh = true; this.clear(); }
  begin() {
    for (let i = 0; i < this.sm.length; i++) { this.sm[i].snap(this.sm[i].t); this.v[this.ids[i]] = this.sm[i].t; }
    this.norm = this.normT; this.g = dbToLin(this.p.level) * this.norm; this.dg = 0; this.fresh = false;
    this.init();
  }
  tick() {
    const sm = this.sm, ids = this.ids, v = this.v;
    for (let i = 0; i < sm.length; i++) v[ids[i]] = sm[i].next();
    this.norm += (this.normT - this.norm) * 0.08;
    this.dg = (dbToLin(v.level) * this.norm - this.g) / CTL;
    const c = 1 - v.width; this.wc = c; this.ws = Math.sqrt(Math.max(0, 1 - c * c));
    this.ctl(v);
  }
  process(inL, inR, oL, oR, n) {
    if (this.fresh) this.begin();
    let o = 0;
    while (o < n) {
      if (this.cnt <= 0) { this.tick(); this.cnt = CTL; }
      const m = Math.min(this.cnt, n - o);
      this.run(oL, oR, o, o + m);
      this.cnt -= m; o += m;
    }
  }
}
export const SOURCES = {};
function reg(id, label, group, params, Ctor, ...args) {
  SOURCES[id] = { id, label, group, params, create: (sr, seed = 1) => new Ctor(sr, seed, ...args) };
}
const LEVEL = (def) => P('level', 'Niveau', -48, -6, def, { unit: 'dB', ms: 30 });
const WIDTH = (def) => P('width', 'Largeur stéréo', 0, 1, def);

// =====================================================================================================================
// 1. BRUIT BLANC : gaussien, spectre plat. Niveau, largeur, et deux coupures (graves / aigus) à l'état ouvert par défaut.
// =====================================================================================================================
const WHITE_PARAMS = [
  LEVEL(-15), WIDTH(0.6),
  P('lowcut', 'Coupure graves', 20, 2000, 20, { curve: 'exp', unit: 'Hz' }),
  P('highcut', 'Coupure aigus', 1000, 20000, 20000, { curve: 'exp', unit: 'Hz' }),
];
class White extends Base {
  constructor(sr, seed) {
    super(sr, seed, WHITE_PARAMS, 1);
    this.hpL = new Biquad(); this.hpR = new Biquad(); this.lpL = new Biquad(); this.lpR = new Biquad();
    this.fh = -1; this.fl = -1; this.normT = 1.1; // compense la perte de la coupure à 20 kHz
  }
  clear() { this.hpL.reset(); this.hpR.reset(); this.lpL.reset(); this.lpR.reset(); }
  ctl(v) {
    if (Math.abs(v.lowcut - this.fh) > this.fh * 2e-3) { this.fh = v.lowcut; this.hpL.set('hp', this.fh, 0.707, 0, this.sr); this.hpR.set('hp', this.fh, 0.707, 0, this.sr); }
    if (Math.abs(v.highcut - this.fl) > this.fl * 2e-3) { this.fl = v.highcut; this.lpL.set('lp', this.fl, 0.707, 0, this.sr); this.lpR.set('lp', this.fl, 0.707, 0, this.sr); }
  }
  run(oL, oR, a, b) {
    const rand = this.rand, wc = this.wc, ws = this.ws, dg = this.dg; let g = this.g;
    for (let i = a; i < b; i++) {
      const x = gauss(rand), y = gauss(rand);
      const l = this.lpL.process(this.hpL.process(x)), r = this.lpR.process(this.hpR.process(wc * x + ws * y));
      g += dg; oL[i] = lim(l * g); oR[i] = lim(r * g);
    }
    this.g = g;
  }
}

// =====================================================================================================================
// Bruits colorés (2, 3, 4) : bruit blanc gaussien → filtres de pente.
//  - rose  : cascade de sections pôle/zéro du 1er ordre (pôles espacés de R, zéros à pôle·R^γ) : PSD ∝ f^(−2γ), γ = 0,5 → −3 dB/oct,
//            précis (ondulation < 0,3 dB) de ≈ 20 Hz à ≈ 0,4·sr, indépendant de la fréquence d'échantillonnage ;
//  - brun  : intégrateur à fuite (−6 dB/oct, coin de fuite réglable) + bloqueur de continu : aucune dérive ;
//  - rouge : intégrateur à fuite + moitié d'intégrateur fractionnaire réglable (pente totale −7,5…−12 dB/oct, −9 par défaut).
// =====================================================================================================================
const FR_F0 = 5, FR_R = 3.1, DB_PER_GAMMA = 6.0206;
class FracDesign {
  constructor(sr) {
    this.sr = sr;
    this.n = clamp(1 + Math.floor(Math.log(0.45 * sr / FR_F0) / Math.log(FR_R)), 1, 14);
    this.g = new Float64Array(14); this.b = new Float64Array(14); this.a = new Float64Array(14); this.az = new Float64Array(14);
    this.gamma = -1;
  }
  design(gamma) {
    this.gamma = gamma; const zr = FR_R ** gamma;
    for (let i = 0; i < this.n; i++) {
      const fp = FR_F0 * FR_R ** i, ap = Math.exp(-TAU * fp / this.sr), az = Math.exp(-TAU * fp * zr / this.sr), g = (1 - ap) / (1 - az);
      this.g[i] = g; this.b[i] = -g * az; this.a[i] = ap; this.az[i] = az;
    }
  }
  /** |H|² en fonction de cos ω */
  mag2(c) {
    let m = 1;
    for (let i = 0; i < this.n; i++) { const az = this.az[i], ap = this.a[i], g = this.g[i]; m *= g * g * (1 - 2 * az * c + az * az) / (1 - 2 * ap * c + ap * ap); }
    return m;
  }
}
const frac = (d, z, x) => { for (let i = 0, n = d.n; i < n; i++) { const y = d.g[i] * x + z[i]; z[i] = d.b[i] * x + d.a[i] * y; x = y; } return x; };

const PINK_PARAMS = [
  LEVEL(-15), WIDTH(0.6),
  P('slope', 'Pente', -4.5, -1.5, -3, { unit: 'dB/oct' }),
];
const BROWN_PARAMS = [
  LEVEL(-14), WIDTH(0.6),
  P('leak', 'Fuite grave', 12, 250, 22, { curve: 'exp', unit: 'Hz' }),
  P('swell', 'Houle', 0, 1, 0),
];
const RED_PARAMS = [
  LEVEL(-14), WIDTH(0.6),
  P('slope', 'Pente', -12, -7.5, -9, { unit: 'dB/oct' }),
  P('leak', 'Fuite grave', 12, 250, 30, { curve: 'exp', unit: 'Hz' }),
];
class ColorNoise extends Base {
  constructor(sr, seed, mode) {
    super(sr, seed, mode === 'pink' ? PINK_PARAMS : mode === 'brown' ? BROWN_PARAMS : RED_PARAMS, mode === 'pink' ? 2 : mode === 'brown' ? 3 : 4);
    this.mode = mode;
    this.fd = new FracDesign(sr); this.zL = new Float64Array(14); this.zR = new Float64Array(14);
    this.dcL = new DCBlock(sr, 10); this.dcR = new DCBlock(sr, 10);
    this.yl = 0; this.yr = 0; this.rho = 0; this.rhoK = -1; this.sw = new SlowRand(this.rand, sr, 0.3);
    this.gam = -1;
    this.renorm();
  }
  gammaOf(slope) { return this.mode === 'pink' ? -slope / DB_PER_GAMMA : -slope / DB_PER_GAMMA - 1; }
  onSet(id) { if (id === 'slope' || id === 'leak') this.renorm(); }
  /** Normalise au niveau RMS visé en tenant compte du gain en variance de toute la chaîne (réglages cibles). */
  renorm() {
    const p = this.p, sr = this.sr, mode = this.mode;
    const fd = this.nd || (this.nd = new FracDesign(sr));
    if (mode !== 'brown') fd.design(this.gammaOf(p.slope));
    const rho = mode === 'pink' ? 0 : Math.exp(-TAU * p.leak / sr), r = 1 - TAU * 10 / sr;
    const v = varGain(sr, (c) => {
      let m = 1;
      if (mode !== 'pink') m *= 1 / (1 - 2 * rho * c + rho * rho);
      if (mode !== 'brown') m *= fd.mag2(c);
      if (mode !== 'pink') m *= (2 - 2 * c) / (1 - 2 * r * c + r * r);
      return m;
    });
    this.normT = 1 / Math.sqrt(Math.max(1e-12, v));
  }
  clear() { this.zL.fill(0); this.zR.fill(0); this.yl = this.yr = 0; this.dcL.reset(); this.dcR.reset(); }
  init() { this.gam = -1; this.rhoK = -1; }
  ctl(v) {
    if (this.mode !== 'brown') { const g = this.gammaOf(v.slope); if (Math.abs(g - this.gam) > 1e-4) { this.gam = g; this.fd.design(g); } }
    if (this.mode !== 'pink' && Math.abs(v.leak - this.rhoK) > 1e-3 * this.rhoK) { this.rhoK = v.leak; this.rho = Math.exp(-TAU * v.leak / this.sr); }
    this.swell = this.mode === 'brown' ? v.swell : 0;
  }
  run(oL, oR, a, b) {
    const rand = this.rand, wc = this.wc, ws = this.ws, dg = this.dg, fd = this.fd, rho = this.rho, mode = this.mode, swell = this.swell, sw = this.sw;
    const useLeak = mode !== 'pink', useFrac = mode !== 'brown';
    let g = this.g, yl = this.yl, yr = this.yr;
    for (let i = a; i < b; i++) {
      const x = gauss(rand), y = gauss(rand);
      let l = x, r = wc * x + ws * y;
      if (useLeak) { yl = l + rho * yl; yr = r + rho * yr; l = this.dcL.process(yl); r = this.dcR.process(yr); }
      if (useFrac) { l = frac(fd, this.zL, l); r = frac(fd, this.zR, r); }
      let s = 1;
      if (swell > 0) { s = 1 + swell * 0.85 * sw.next(); } else sw.next();
      g += dg; const gg = g * s; oL[i] = lim(l * gg); oR[i] = lim(r * gg);
    }
    this.g = g; this.yl = yl; this.yr = yr;
  }
}

reg('white', 'Bruit blanc', 'bruit', WHITE_PARAMS, White);
reg('pink', 'Bruit rose', 'bruit', PINK_PARAMS, ColorNoise, 'pink');
reg('brown', 'Bruit brun', 'bruit', BROWN_PARAMS, ColorNoise, 'brown');
reg('red', 'Bruit rouge', 'bruit', RED_PARAMS, ColorNoise, 'red');

// =====================================================================================================================
// 5. STATIQUE RADIO : souffle limité en bande (bande réglable, dérive d'accord) × flottement AM (fading lent + scintillement rapide)
//    + crépitements (rafales de bruit large à décroissance de 0,3–2,5 ms, Poisson) + sifflement hétérodyne occasionnel
//    (sinus qui descend vers le « battement nul » puis remonte, enveloppe en cloche, premier événement < 0,5 s).
// =====================================================================================================================
const RADIO_PARAMS = [
  LEVEL(-16), WIDTH(0.5),
  P('center', 'Fréquence d\'accord', 400, 9000, 2400, { curve: 'exp', unit: 'Hz' }),
  P('bandwidth', 'Largeur de bande', 0.3, 4, 1.6, { unit: 'oct' }),
  P('drift', 'Dérive d\'accord', 0, 1, 0.35),
  P('crackle', 'Crépitements', 0, 1, 0.45),
  P('flutter', 'Flottement AM', 0, 1, 0.4),
  P('whistle', 'Sifflement', 0, 1, 0.4),
];
const copyCoef = (d, s) => { d.b0 = s.b0; d.b1 = s.b1; d.b2 = s.b2; d.a1 = s.a1; d.a2 = s.a2; };
/** |H|² d'un biquad en fonction de cos ω */
const bqMag2 = (q, c) => {
  const c2 = 2 * c * c - 1;
  const num = q.b0 * q.b0 + q.b1 * q.b1 + q.b2 * q.b2 + 2 * (q.b0 * q.b1 + q.b1 * q.b2) * c + 2 * q.b0 * q.b2 * c2;
  const den = 1 + q.a1 * q.a1 + q.a2 * q.a2 + 2 * (q.a1 + q.a1 * q.a2) * c + 2 * q.a2 * c2;
  return num / Math.max(1e-12, den);
};
class Radio extends Base {
  constructor(sr, seed) {
    super(sr, seed, RADIO_PARAMS, 5);
    const r = this.rand, csr = sr / CTL;
    this.hpL = new Biquad(); this.lpL = new Biquad(); this.hpR = new Biquad(); this.lpR = new Biquad();
    this.tmpH = new Biquad(); this.tmpL = new Biquad();
    this.d1 = new SlowRand(r, csr, 0.45); this.d2 = new SlowRand(r, csr, 2.1);
    this.aL1 = new SlowRand(r, csr, 0.4); this.aL2 = new SlowRand(r, csr, 9); this.aR1 = new SlowRand(r, csr, 0.5); this.aR2 = new SlowRand(r, csr, 11);
    this.amL = 1; this.amR = 1; this.damL = 0; this.damR = 0;
    this.ceL = 0; this.ceR = 0; this.cdL = 0.9; this.cdR = 0.9; this.npL = 0; this.npR = 0; this.pc = 0;
    this.wLeft = 0; this.wTotal = 1; this.wGap = 0; this.wph = 0; this.winc = 0; this.wenv = 0; this.dwenv = 0; this.wfs = 2000; this.wpL = 0.7; this.wpR = 0.7;
    this.bn = 1; this.bnT = 1; this.wg = 0;
    this.renormBand(); this.wGap = (0.15 + 0.3 * r()) * sr;
  }
  onSet(id) { if (id === 'center' || id === 'bandwidth') this.renormBand(); }
  /** Normalise le niveau du souffle selon la bande (réglages cibles, hors dérive). */
  renormBand() {
    const p = this.p, h = this.tmpH, l = this.tmpL, half = 2 ** (p.bandwidth / 2);
    h.set('hp', p.center / half, 0.707, 0, this.sr); l.set('lp', p.center * half, 0.707, 0, this.sr);
    this.bnT = 1 / Math.sqrt(Math.max(1e-9, varGain(this.sr, (c) => bqMag2(h, c) * bqMag2(l, c))));
  }
  clear() {
    this.hpL.reset(); this.lpL.reset(); this.hpR.reset(); this.lpR.reset();
    this.ceL = this.ceR = this.npL = this.npR = 0; this.wLeft = 0; this.wenv = 0; this.wGap = (0.15 + 0.3 * this.rand()) * this.sr;
  }
  init() { this.bn = this.bnT; this.amL = this.amR = 1; this.damL = this.damR = 0; }
  spawnCrackle() {
    const r = this.rand, u = r(), amp = 0.35 + 3.4 * u * u * u, d = Math.exp(-1 / ((0.0003 + 0.0022 * r()) * this.sr));
    const both = r() >= this.v.width, toL = both || r() < 0.5, toR = both || !toL;
    if (toL) { this.ceL = amp; this.cdL = d; }
    if (toR) { this.ceR = amp * (1 - 0.4 * this.v.width * r()); this.cdR = d; }
  }
  ctl(v) {
    const sr = this.sr, r = this.rand;
    // accord : le centre de la bande dérive d'au plus ≈ ±1 octave
    const cx = clamp(v.center * 2 ** (v.drift * (0.8 * this.d1.next() + 0.35 * this.d2.next())), 120, sr * 0.4);
    const half = 2 ** (v.bandwidth / 2), lo = cx / half, hi = Math.min(cx * half, sr * 0.45);
    this.hpL.set('hp', lo, 0.707, 0, sr); this.lpL.set('lp', hi, 0.707, 0, sr); copyCoef(this.hpR, this.hpL); copyCoef(this.lpR, this.lpL);
    this.bn += (this.bnT - this.bn) * 0.08;
    // flottement AM : fading lent + scintillement, R en partie indépendant selon la largeur
    const f = v.flutter, w = v.width;
    const mL = 0.5 + 0.25 * this.aL1.next() + 0.25 * this.aL2.next(), mR = 0.5 + 0.25 * this.aR1.next() + 0.25 * this.aR2.next();
    const comp = 1 / (1 - 0.42 * f);
    const tL = (1 - f * (1 - mL)) * comp, tR = (1 - f * (1 - ((1 - w) * mL + w * mR))) * comp;
    this.damL = (tL - this.amL) / CTL; this.damR = (tR - this.amR) / CTL;
    this.pc = v.crackle * 55 / sr;
    // sifflement hétérodyne
    if (this.wLeft > 0) {
      this.wLeft -= CTL;
      if (this.wLeft <= 0) { this.wLeft = 0; this.wGap = (1.5 + 5 * r()) * sr; }
    } else {
      this.wGap -= CTL;
      if (this.wGap <= 0) {
        this.wTotal = (1.2 + 2.2 * r()) * sr; this.wLeft = this.wTotal; this.wfs = 1100 + 2400 * r();
        const pan = 0.5 + (r() - 0.5) * w; this.wpL = Math.cos(pan * Math.PI / 2); this.wpR = Math.sin(pan * Math.PI / 2);
      }
    }
    let envT = 0;
    if (this.wLeft > 0) {
      const u = 1 - this.wLeft / this.wTotal, s = Math.sin(Math.PI * u);
      envT = s * s * v.whistle * 1.6; this.winc = TAU * (80 + this.wfs * Math.abs(2 * u - 1) ** 1.4) / sr;
    }
    this.dwenv = (envT - this.wenv) / CTL;
  }
  run(oL, oR, a, b) {
    const rand = this.rand, wc = this.wc, ws = this.ws, dg = this.dg, pc = this.pc, bn = this.bn;
    let g = this.g, amL = this.amL, amR = this.amR, ceL = this.ceL, ceR = this.ceR, npL = this.npL, npR = this.npR, wph = this.wph, wenv = this.wenv;
    const dL = this.damL, dR = this.damR, winc = this.winc, dwenv = this.dwenv;
    for (let i = a; i < b; i++) {
      const x = gauss(rand), y = gauss(rand);
      amL += dL; amR += dR;
      let l = this.lpL.process(this.hpL.process(x)) * bn * amL, r = this.lpR.process(this.hpR.process(wc * x + ws * y)) * bn * amR;
      if (pc > 0 && rand() < pc) { this.ceL = ceL; this.ceR = ceR; this.spawnCrackle(); ceL = this.ceL; ceR = this.ceR; }
      if (ceL > 1e-4 || ceR > 1e-4) { // bruit de rafale commun, décorrélé selon la largeur
        const n1 = gauss(rand), n = wc * n1 + ws * gauss(rand);
        if (ceL > 1e-4) { l += (n1 - 0.85 * npL) * ceL; ceL *= this.cdL; } npL = n1;
        if (ceR > 1e-4) { r += (n - 0.85 * npR) * ceR; ceR *= this.cdR; } npR = n;
      }
      if (wenv > 1e-5 || dwenv > 0) { wph += winc; if (wph > TAU) wph -= TAU; const s = Math.sin(wph) * wenv; l += s * this.wpL; r += s * this.wpR; wenv += dwenv; if (wenv < 0) wenv = 0; }
      g += dg; oL[i] = lim(l * g); oR[i] = lim(r * g);
    }
    this.g = g; this.amL = amL; this.amR = amR; this.ceL = ceL; this.ceR = ceR; this.npL = npL; this.npR = npR; this.wph = wph; this.wenv = wenv;
  }
}

// =====================================================================================================================
// 6. RONFLEMENT SECTEUR : fondamentale 50 / 60 Hz + série d'harmoniques (récurrence de Tchebychev : 1 sin + 1 cos par phase),
//    arête de redresseur (√|sin| : harmoniques paires en n^-1,5), battement lent (2e jeu d'oscillateurs désaccordé de `beating` Hz,
//    R battant à un rythme légèrement différent), instabilité du secteur (fréquence ±0,4 %, affaissement d'amplitude).
// =====================================================================================================================
const HUM_PARAMS = [
  LEVEL(-16), WIDTH(0.5),
  PCHOICE('mains', 'Secteur', ['50 Hz', '60 Hz'], 0),
  P('harmonics', 'Harmoniques', 0, 1, 0.5),
  P('buzz', 'Bourdonnement (redresseur)', 0, 1, 0.25),
  P('beating', 'Battement', 0, 2.5, 0.4, { unit: 'Hz' }),
  P('drift', 'Instabilité du secteur', 0, 1, 0.25),
];
const HUM_N = 12, BZ_MEAN = 0.7627;
class Hum extends Base {
  constructor(sr, seed) {
    super(sr, seed, HUM_PARAMS, 6);
    const r = this.rand;
    this.shape = new Float64Array(HUM_N + 1); this.hw = new Float64Array(HUM_N + 1);
    for (let n = 2; n <= HUM_N; n++) this.shape[n] = (n % 2 ? 1 : 0.55) / n ** 0.8;
    this.nh = HUM_N; this.bz = 0; this.f = 50; this.pa = r() * TAU; this.pbL = this.pa; this.pbR = this.pa; this.off = 0;
    this.dA = 0; this.dBL = 0; this.dBR = 0; this.sag = 1; this.dsag = 0;
    this.s1 = new SlowRand(r, sr / CTL, 0.23); this.s2 = new SlowRand(r, sr / CTL, 0.17);
    this.normT = 1.55;
  }
  clear() { this.pbL = this.pbR = this.pa; }
  init() { this.f = this.p.mains ? 60 : 50; this.pbL = this.pbR = this.pa; this.sag = 1; this.dsag = 0; }
  wave(phi) {
    const s = Math.sin(phi), c2 = 2 * Math.cos(phi), hw = this.hw;
    let sp = 0, sc = s, acc = s;
    for (let n = 2, N = this.nh; n <= N; n++) { const sn = c2 * sc - sp; acc += hw[n] * sn; sp = sc; sc = sn; }
    return acc + this.bz * (Math.sqrt(s < 0 ? -s : s) - BZ_MEAN);
  }
  ctl(v) {
    const sr = this.sr, tf = this.p.mains ? 60 : 50;
    this.f += (tf - this.f) * 0.03;
    this.nh = Math.max(1, Math.min(HUM_N, Math.floor(0.45 * sr / this.f)));
    let pw = 1;
    for (let n = 2; n <= HUM_N; n++) { const a = n <= this.nh ? v.harmonics * this.shape[n] : 0; this.hw[n] = a; pw += a * a; }
    this.bz = v.buzz * 2.4;
    const bzPow = this.bz * this.bz * 0.055;
    this.normT = 1.5 / Math.sqrt(0.5 * pw + bzPow);
    const fa = this.f * (1 + 0.004 * v.drift * this.s1.next());
    this.dA = TAU * fa / sr; this.dBL = TAU * (fa + v.beating) / sr; this.dBR = TAU * (fa + v.beating * (1 + 0.4 * v.width)) / sr;
    this.off = v.width * Math.PI * 0.5;
    const st = 1 - 0.25 * v.drift * (0.5 + 0.5 * this.s2.next()); this.dsag = (st - this.sag) / CTL;
  }
  run(oL, oR, a, b) {
    const dg = this.dg, dA = this.dA, dBL = this.dBL, dBR = this.dBR, off = this.off;
    let g = this.g, pa = this.pa, pbL = this.pbL, pbR = this.pbR, sg = this.sag;
    for (let i = a; i < b; i++) {
      pa += dA; pbL += dBL; pbR += dBR;
      if (pa > TAU) pa -= TAU; if (pbL > TAU) pbL -= TAU; if (pbR > TAU) pbR -= TAU;
      const l = 0.5 * (this.wave(pa) + this.wave(pbL)), r = 0.5 * (this.wave(pa + off) + this.wave(pbR + off));
      sg += this.dsag; g += dg; const gg = g * sg;
      oL[i] = lim(l * gg); oR[i] = lim(r * gg);
    }
    this.g = g; this.pa = pa; this.pbL = pbL; this.pbR = pbR; this.sag = sg;
  }
}

reg('radiostatic', 'Statique radio', 'texture', RADIO_PARAMS, Radio);
reg('hum', 'Ronflement secteur', 'tonal', HUM_PARAMS, Hum);

// =====================================================================================================================
// 7. OSCILLATEURS ANALOGIQUES : pile de 1 à 7 voix désaccordées (dent de scie / carré / triangle / sinus), PolyBLEP sur les arêtes,
//    largeur d'impulsion appliquée à TOUTES les formes par déformation de phase (carré = vrai PWM, dent de scie asymétrique, etc.),
//    sous-oscillateur sinus à l'octave inférieure, dérive analogique de ±1,5 cent par voix, voix réparties dans le champ stéréo.
//    Changement de forme d'onde : fondu enchaîné de 12 ms (pas de clic). Hauteur en Hz (l'interface peut l'afficher en note).
// =====================================================================================================================
const ANALOG_PARAMS = [
  LEVEL(-15), WIDTH(0.7),
  PCHOICE('wave', 'Forme d\'onde', ['Dent de scie', 'Carré', 'Triangle', 'Sinus'], 0),
  P('voices', 'Voix', 1, 7, 3, { curve: 'int' }),
  P('detune', 'Désaccord', 0, 60, 14, { unit: 'cents' }),
  P('pitch', 'Hauteur', 20, 2000, 110, { curve: 'exp', unit: 'Hz', hint: 'note' }),
  P('pw', 'Largeur d\'impulsion', 0.05, 0.95, 0.5),
  P('sub', 'Sous-oscillateur', 0, 1, 0.3),
];
const SQ3 = Math.sqrt(3), SQ2 = Math.sqrt(2);
/** Une période d'oscillateur, RMS ≈ 1 à pw = 0,5. ph ∈ [0,1), dt = incrément de phase, pw = largeur (déformation de phase). */
function oscShape(w, ph, dt, pw) {
  const pp = ph < pw ? 0.5 * ph / pw : 0.5 + 0.5 * (ph - pw) / (1 - pw);
  if (w === 0) return (2 * pp - 1 - blep(ph, dt)) * SQ3;
  if (w === 1) { let t = ph - pw; if (t < 0) t += 1; return (ph < pw ? 1 : -1) + blep(ph, dt) - blep(t, dt); }
  if (w === 2) return (4 * Math.abs(pp - 0.5) - 1) * SQ3;
  return Math.sin(TAU * pp) * SQ2;
}
const VOICE_K = [0, -1, 1, -2, 2, -3, 3];
class Analog extends Base {
  constructor(sr, seed) {
    super(sr, seed, ANALOG_PARAMS, 7);
    const r = this.rand, csr = sr / CTL;
    this.ph = new Float64Array(7); this.dt = new Float64Array(7); this.vg = new Float64Array(7);
    this.aL = new Float64Array(7); this.aR = new Float64Array(7); this.daL = new Float64Array(7); this.daR = new Float64Array(7);
    this.slop = []; for (let i = 0; i < 7; i++) { this.ph[i] = r(); this.slop.push(new SlowRand(r, csr, 0.2 + 0.5 * r())); }
    this.unit = 0; this.sp = r() * TAU; this.sinc = 0; this.sa = 0; this.dsa = 0;
    this.wv = 0; this.wOld = 0; this.xf = 1; this.pw = 0.5;
    this.normT = 1.0;
  }
  clear() { this.vg.fill(0); this.aL.fill(0); this.aR.fill(0); this.daL.fill(0); this.daR.fill(0); this.xf = 1; }
  init() {
    const V = this.p.voices; for (let i = 0; i < 7; i++) this.vg[i] = i < V ? 1 : 0;
    this.unit = V > 1 ? this.p.detune / Math.ceil((V - 1) / 2) : 0; this.wv = this.wOld = this.p.wave; this.xf = 1;
    this.sub0 = true; this.settle = true;
  }
  ctl(v) {
    const V = this.p.voices, sr = this.sr, maxK = Math.ceil((V - 1) / 2);
    const unitT = maxK ? v.detune / maxK : 0; this.unit += (unitT - this.unit) * 0.15;
    if (this.p.wave !== this.wv) { this.wOld = this.wv; this.wv = this.p.wave; this.xf = 0; }
    let sum = 0;
    for (let i = 0; i < 7; i++) { this.vg[i] += ((i < V ? 1 : 0) - this.vg[i]) * 0.12; sum += this.vg[i] * this.vg[i]; }
    const nv = 1 / Math.sqrt(Math.max(0.05, sum));
    for (let i = 0; i < 7; i++) {
      const k = VOICE_K[i], x = maxK ? clamp(k / maxK, -1, 1) * v.width : 0, ang = (x + 1) * Math.PI / 4;
      const tl = this.vg[i] * nv * Math.cos(ang) * SQ2, tr = this.vg[i] * nv * Math.sin(ang) * SQ2;
      if (this.settle) { this.aL[i] = tl; this.aR[i] = tr; this.daL[i] = this.daR[i] = 0; }
      else if (i >= V && this.vg[i] < 1e-3 && this.aL[i] < 1e-3 && this.aR[i] < 1e-3) { this.vg[i] = 0; this.aL[i] = this.aR[i] = this.daL[i] = this.daR[i] = 0; } // voix éteinte : on la saute
      else { this.daL[i] = (tl - this.aL[i]) / CTL; this.daR[i] = (tr - this.aR[i]) / CTL; }
      this.dt[i] = clamp(v.pitch * 2 ** ((k * this.unit + this.slop[i].next() * 1.5) / 1200) / sr, 1e-6, 0.45);
    }
    this.pw = v.pw; this.sinc = TAU * 0.5 * v.pitch / sr;
    const sa = v.sub * 0.8; if (this.settle) { this.sa = sa; this.dsa = 0; } else this.dsa = (sa - this.sa) / CTL;
    this.settle = false;
  }
  run(oL, oR, a, b) {
    const dg = this.dg, ph = this.ph, dt = this.dt, aL = this.aL, aR = this.aR, daL = this.daL, daR = this.daR, pw = this.pw, dsa = this.dsa;
    let g = this.g, sp = this.sp, sa = this.sa, xf = this.xf; const sinc = this.sinc, wv = this.wv, wo = this.wOld, dxf = 1 / (0.012 * this.sr);
    for (let i = a; i < b; i++) {
      let l = 0, r = 0;
      for (let k = 0; k < 7; k++) {
        let al = aL[k], ar = aR[k];
        const dl = daL[k], dr = daR[k];
        if (al === 0 && ar === 0 && dl === 0 && dr === 0) continue;
        let p = ph[k] + dt[k]; if (p >= 1) p -= 1; ph[k] = p;
        let s = oscShape(wv, p, dt[k], pw);
        if (xf < 1) s = s * xf + oscShape(wo, p, dt[k], pw) * (1 - xf);
        aL[k] = al += dl; aR[k] = ar += dr;
        l += s * al; r += s * ar;
      }
      sp += sinc; if (sp > TAU) sp -= TAU; sa += dsa;
      const sb = Math.sin(sp) * sa; l += sb; r += sb;
      if (xf < 1) { xf += dxf; if (xf > 1) xf = 1; }
      g += dg; oL[i] = lim(l * g); oR[i] = lim(r * g);
    }
    this.g = g; this.sp = sp; this.sa = sa; this.xf = xf;
  }
}

// =====================================================================================================================
// 8. OSCILLATEURS INSTABLES : dent de scie (PolyBLEP) + impulsion (PWM) + sous-triangle, dont la hauteur marche au hasard
//    (dérive lente ±3,6 demi-tons, instabilité rapide 6–13 Hz), plus des événements aléatoires (Poisson, `glitch` /s) :
//    synchro dure forcée (40–260 ms), saut de hauteur (±1…9 demi-tons, 30–200 ms), décrochage d'amplitude (8–60 ms) et
//    changement brutal de rapport d'accord ; chaque événement creuse l'amplitude (affaissement `sag`, retour en ≈ 0,25 s).
// =====================================================================================================================
const UNSTABLE_PARAMS = [
  LEVEL(-16), WIDTH(0.5),
  P('pitch', 'Hauteur de base', 30, 1000, 140, { curve: 'exp', unit: 'Hz' }),
  P('drift', 'Dérive', 0, 1, 0.5),
  P('instability', 'Instabilité', 0, 1, 0.45),
  P('glitch', 'Taux de glitchs', 0, 6, 0.9, { unit: '/s' }),
  P('sag', 'Affaissement', 0, 1, 0.4),
];
const RATIOS = [0.5, 0.75, 1.5, 2, 3.01];
class Unstable extends Base {
  constructor(sr, seed) {
    super(sr, seed, UNSTABLE_PARAMS, 8);
    const r = this.rand, csr = sr / CTL;
    this.w1 = new SlowRand(r, csr, 0.35); this.w2 = new SlowRand(r, csr, 0.11); this.w3 = new SlowRand(r, csr, 6.5); this.w4 = new SlowRand(r, csr, 13);
    this.w5 = new SlowRand(r, csr, 0.22); this.wp = new SlowRand(r, csr, 1.7); this.wr = new SlowRand(r, csr, 0.8); this.wd = new SlowRand(r, csr, 0.6);
    this.paL = r(); this.pbL = r(); this.psL = r(); this.paR = this.paL; this.pbR = this.pbL; this.psR = this.psL;
    this.dAL = 0; this.dBL = 0; this.dSL = 0; this.dAR = 0; this.dBR = 0; this.dSR = 0; this.pwB = 0.5;
    this.evType = 0; this.evLeft = 0; this.jumpT = 0; this.jumpC = 0; this.duckT = 1; this.duckC = 1; this.ratioT = 1.003; this.ratioC = 1.003; this.dip = 0;
    this.sg = 1; this.dsg = 0; this.sync = false; this.fNow = 140;
    this.normT = 2.28;
  }
  clear() { this.evType = 0; this.evLeft = 0; this.jumpT = this.jumpC = 0; this.duckT = this.duckC = 1; this.dip = 0; this.ratioT = this.ratioC = 1.003; }
  init() { this.sg = 1; this.dsg = 0; this.first = true; }
  ctl(v) {
    const sr = this.sr, r = this.rand;
    if (this.evLeft > 0) { this.evLeft -= CTL; if (this.evLeft <= 0) { this.evType = 0; this.jumpT = 0; this.duckT = 1; this.ratioT = 1.003; this.sync = false; } }
    if (this.evType === 0 && v.glitch > 0 && r() < v.glitch * CTL / sr) {
      const u = r();
      if (u < 0.3) { this.evType = 1; this.evLeft = (0.04 + 0.22 * r()) * sr; this.ratioT = 1.3 + 3.2 * r(); this.sync = true; }
      else if (u < 0.58) { this.evType = 2; this.evLeft = (0.03 + 0.17 * r()) * sr; this.jumpT = (r() < 0.5 ? -1 : 1) * (1 + 8 * r()); }
      else if (u < 0.8) { this.evType = 3; this.evLeft = (0.008 + 0.052 * r()) * sr; this.duckT = 0; }
      else { this.evType = 4; this.evLeft = (0.1 + 0.5 * r()) * sr; this.ratioT = RATIOS[Math.floor(r() * 5)]; }
      this.dip = 1;
    }
    this.jumpC += (this.jumpT - this.jumpC) * (this.jumpT !== 0 ? 0.35 : 0.1);
    this.duckC += (this.duckT - this.duckC) * 0.4;
    this.ratioC += (this.ratioT - this.ratioC) * 0.4; this.dip *= 0.998;
    const semi = v.drift * (2.6 * this.w1.next() + 1.0 * this.w2.next()) + v.instability * (0.55 * this.w3.next() + 0.22 * this.w4.next()) + this.jumpC;
    const fL = v.pitch * 2 ** (semi / 12), fR = fL * 2 ** (v.width * 0.25 * this.wr.next() / 12);
    this.fNow = fL;
    const det = 1 + 0.02 * v.drift * this.wd.next();
    this.dAL = clamp(fL / sr, 1e-6, 0.4); this.dAR = clamp(fR / sr, 1e-6, 0.4);
    this.dBL = clamp(this.dAL * this.ratioC * det, 1e-6, 0.45); this.dBR = clamp(this.dAR * this.ratioC * det, 1e-6, 0.45);
    this.dSL = this.dAL * 0.5; this.dSR = this.dAR * 0.5;
    this.pwB = clamp(0.5 + 0.42 * v.instability * this.wp.next(), 0.08, 0.92);
    const sgT = (1 - v.sag * (0.5 * (0.5 + 0.5 * this.w5.next()) + 0.45 * this.dip)) * this.duckC;
    if (this.first) { this.sg = sgT; this.dsg = 0; this.first = false; } else this.dsg = (sgT - this.sg) / CTL;
  }
  run(oL, oR, a, b) {
    const dg = this.dg, dsg = this.dsg, pw = this.pwB, sync = this.sync;
    const dAL = this.dAL, dBL = this.dBL, dSL = this.dSL, dAR = this.dAR, dBR = this.dBR, dSR = this.dSR;
    let g = this.g, sg = this.sg, paL = this.paL, pbL = this.pbL, psL = this.psL, paR = this.paR, pbR = this.pbR, psR = this.psR;
    for (let i = a; i < b; i++) {
      paL += dAL; if (paL >= 1) { paL -= 1; if (sync) pbL = paL * dBL / dAL; }
      pbL += dBL; if (pbL >= 1) pbL -= 1;
      psL += dSL; if (psL >= 1) psL -= 1;
      paR += dAR; if (paR >= 1) { paR -= 1; if (sync) pbR = paR * dBR / dAR; }
      pbR += dBR; if (pbR >= 1) pbR -= 1;
      psR += dSR; if (psR >= 1) psR -= 1;
      let tl = pbL - pw; if (tl < 0) tl += 1; let tr = pbR - pw; if (tr < 0) tr += 1;
      const l = (2 * paL - 1 - blep(paL, dAL)) * 0.62 + ((pbL < pw ? 1 : -1) + blep(pbL, dBL) - blep(tl, dBL)) * 0.38 + (4 * Math.abs(psL - 0.5) - 1) * 0.45;
      const r = (2 * paR - 1 - blep(paR, dAR)) * 0.62 + ((pbR < pw ? 1 : -1) + blep(pbR, dBR) - blep(tr, dBR)) * 0.38 + (4 * Math.abs(psR - 0.5) - 1) * 0.45;
      sg += dsg; g += dg; const gg = g * sg; oL[i] = lim(l * gg); oR[i] = lim(r * gg);
    }
    this.g = g; this.sg = sg; this.paL = paL; this.pbL = pbL; this.psL = psL; this.paR = paR; this.pbR = pbR; this.psR = psR;
  }
  viz() { return { freq: this.fNow, event: this.evType, gain: this.sg }; }
}

reg('analog', 'Oscillateurs analogiques', 'tonal', ANALOG_PARAMS, Analog);
reg('unstable', 'Oscillateurs instables', 'tonal', UNSTABLE_PARAMS, Unstable);

// =====================================================================================================================
// 9. LARSEN (source de boucle résonante) : ligne à retard accordée (Hermite) → passe-bas de brillance → écrêteur tanh (gain de boucle
//    G = 0,9…4, borne dure ±1 À L'INTÉRIEUR de la boucle) → bloqueur de continu → retour. Amorcée par une salve de bruit puis
//    entretenue par une injection de bruit infime ; CAG lente en sortie (niveau constant de « bruit accordé » à « hurlement »),
//    puis saturation de sortie réglable. Le retard est compensé de la phase des filtres : la boucle chante à `freq`.
// =====================================================================================================================
const FEEDBACK_PARAMS = [
  LEVEL(-16), WIDTH(0.5),
  P('freq', 'Fréquence de boucle', 40, 2000, 196, { curve: 'exp', unit: 'Hz', hint: 'note' }),
  P('resonance', 'Résonance (gain de boucle)', 0, 1, 0.5),
  P('drive', 'Saturation de sortie', 0.6, 10, 2.2, { curve: 'exp' }),
  P('drift', 'Dérive', 0, 1, 0.3),
  P('bright', 'Brillance', 0, 1, 0.5),
];
class Feedback extends Base {
  constructor(sr, seed) {
    super(sr, seed, FEEDBACK_PARAMS, 9);
    const r = this.rand, csr = sr / CTL, maxd = Math.ceil(sr / 40) + 8;
    this.maxd = maxd; this.dlL = new DelayLine(maxd); this.dlR = new DelayLine(maxd);
    this.dcL = new DCBlock(sr, 20); this.dcR = new DCBlock(sr, 20);
    this.lpL = 0; this.lpR = 0; this.agL = 0.05; this.agR = 0.05; this.ag = 1 - Math.exp(-1 / (0.15 * sr));
    this.dL = 200; this.dR = 200; this.ddL = 0; this.ddR = 0; this.aLP = 0.5; this.G = 1; this.drv = 1; this.cmp = 1; this.drvK = -1; this.mk = 1;
    this.s1 = new SlowRand(r, csr, 0.31); this.s2 = new SlowRand(r, csr, 1.7); this.s3 = new SlowRand(r, csr, 0.5);
    this.amp = 0; this.fNow = 196; this.settle = true;
    this.normT = 1.5;
  }
  clear() { this.dlL.reset(); this.dlR.reset(); this.dcL.reset(); this.dcR.reset(); this.lpL = this.lpR = 0; this.agL = this.agR = 0.05; }
  init() {
    for (let i = 0; i < this.dlL.n; i++) { const x = (this.rand() * 2 - 1) * 0.35; this.dlL.buf[i] = x; this.dlR.buf[i] = x; } // graine de bruit (identique : largeur 0 = mono)
    this.settle = true; this.drvK = -1;
  }
  /** Retard de ligne (échantillons) qui fait chanter la boucle à f malgré la phase du passe-bas (q = 1 − a) et du bloqueur de continu. */
  delayFor(f, q) {
    const w = TAU * f / this.sr, ph = Math.atan2(q * Math.sin(w), 1 - q * Math.cos(w)), lead = Math.atan(20 / f);
    return clamp(this.sr / f - (ph - lead) / w, 2, this.maxd - 4);
  }
  ctl(v) {
    const sr = this.sr;
    const fL = clamp(v.freq * 2 ** (v.drift * 1.5 * (0.5 * this.s1.next() + 0.3 * this.s2.next()) / 12), 20, sr * 0.4);
    const fR = clamp(fL * (1 + v.width * 0.004) * 2 ** (v.drift * v.width * 0.3 * this.s3.next() / 12), 20, sr * 0.4);
    this.fNow = fL;
    const fc = Math.min(sr * 0.45, 500 * 2 ** (5.3 * v.bright)), a = 1 - Math.exp(-TAU * fc / sr), q = 1 - a;
    this.aLP = a; this.G = 0.9 + 3.1 * v.resonance * v.resonance;
    // compensation du filtre à f : module (gain de makeup) et phase (retard), pour que la boucle chante à la fréquence demandée
    const wL = TAU * fL / sr, cs = Math.cos(wL), mag = a / Math.sqrt(1 - 2 * q * cs + q * q);
    this.mk = 1 / Math.max(0.05, mag);
    const dL = this.delayFor(fL, q), dR = this.delayFor(fR, q);
    if (this.settle) { this.dL = dL; this.dR = dR; this.ddL = this.ddR = 0; this.settle = false; } else { this.ddL = (dL - this.dL) / CTL; this.ddR = (dR - this.dR) / CTL; }
    if (Math.abs(v.drive - this.drvK) > 1e-3 * this.drvK) {
      this.drvK = v.drive; this.drv = v.drive; let s = 0;
      for (let i = 0; i < 16; i++) { const t = Math.tanh(v.drive * 0.707 * Math.sin(TAU * (i + 0.5) / 16)); s += t * t; }
      this.cmp = 0.62 / Math.sqrt(Math.max(1e-6, s / 16));
    }
  }
  run(oL, oR, a, b) {
    const rand = this.rand, wc = this.wc, ws = this.ws, dg = this.dg, aLP = this.aLP, G = this.G * this.mk, drv = this.drv, cmp = this.cmp, ag = this.ag, ddL = this.ddL, ddR = this.ddR;
    const inj = 0.004, dlL = this.dlL, dlR = this.dlR;
    let g = this.g, dL = this.dL, dR = this.dR, lpL = this.lpL, lpR = this.lpR, agL = this.agL, agR = this.agR;
    for (let i = a; i < b; i++) {
      const nA = gauss(rand), nB = gauss(rand);
      dL += ddL; dR += ddR;
      lpL += aLP * (dlL.readHermite(dL) - lpL); lpR += aLP * (dlR.readHermite(dR) - lpR);
      const fL = this.dcL.process(Math.tanh(G * lpL)), fR = this.dcR.process(Math.tanh(G * lpR));
      dlL.write(fL + inj * nA); dlR.write(fR + inj * (wc * nA + ws * nB));
      agL += ag * (fL * fL - agL); agR += ag * (fR * fR - agR);
      const yl = Math.tanh(drv * 0.5 * fL / Math.sqrt(agL + 1e-8)) * cmp, yr = Math.tanh(drv * 0.5 * fR / Math.sqrt(agR + 1e-8)) * cmp;
      g += dg; oL[i] = lim(yl * g); oR[i] = lim(yr * g);
    }
    this.g = g; this.dL = dL; this.dR = dR; this.lpL = lpL; this.lpR = lpR; this.agL = agL; this.agR = agR; this.amp = Math.sqrt(agL);
  }
  viz() { return { freq: this.fNow, amp: this.amp, gain: this.G }; }
}

// =====================================================================================================================
// 10. MÉTAL : banc modal de 14 partiels inharmoniques (résonateurs à 2 pôles), excités par des frappes de Poisson (salves de bruit
//     de ≈ 3 échantillons, amplitude et position stéréo aléatoires). Rapport k^(1+0,6·inh)·(1 ± 0,16·inh) ; amortissement
//     croissant avec le rang ; R accordé légèrement plus haut selon la largeur (battements). Première frappe garantie à 10 ms.
// =====================================================================================================================
const METAL_PARAMS = [
  LEVEL(-16), WIDTH(0.6),
  P('pitch', 'Hauteur', 50, 2000, 210, { curve: 'exp', unit: 'Hz', hint: 'note' }),
  P('inharm', 'Inharmonicité', 0, 1, 0.6),
  P('decay', 'Durée de résonance', 0.15, 10, 2.2, { curve: 'exp', unit: 's' }),
  P('bright', 'Brillance', 0, 1, 0.55),
  P('rate', 'Cadence des frappes', 0.2, 20, 2.5, { curve: 'exp', unit: '/s' }),
];
const MN = 14;
class Metal extends Base {
  constructor(sr, seed) {
    super(sr, seed, METAL_PARAMS, 10);
    const r = this.rand;
    this.u = new Float64Array(MN + 1); for (let k = 1; k <= MN; k++) this.u[k] = r() * 2 - 1;
    const A = () => new Float64Array(MN);
    this.c1L = A(); this.c2L = A(); this.gL = A(); this.c1R = A(); this.c2R = A(); this.gR = A();
    this.y1L = A(); this.y2L = A(); this.y1R = A(); this.y2R = A();
    this.key = [-1, -1, -1, -1]; this.ex = 0; this.hitIn = 0; this.pl = 1; this.pr = 1; this.pr0 = 0; this.suma2 = 1;
    this.normT = 1;
  }
  clear() { this.y1L.fill(0); this.y2L.fill(0); this.y1R.fill(0); this.y2R.fill(0); this.ex = 0; }
  init() { this.hitIn = Math.round(0.01 * this.sr); this.key[0] = -1; }
  coefs(v) {
    const sr = this.sr, tilt = 2.4 - 2.2 * v.bright, inh = v.inharm; let s2 = 0;
    for (let k = 1; k <= MN; k++) {
      const ratio = k ** (1 + 0.6 * inh) * (1 + 0.16 * inh * this.u[k]), fL = v.pitch * ratio, fR = fL * (1 + v.width * 0.004 * (1 + this.u[k]));
      const amp = fR < 0.45 * sr ? k ** -tilt : 0, t60 = Math.max(0.02, v.decay * k ** -0.5), r = Math.exp(-6.9078 / (t60 * sr)), gq = amp * Math.sqrt(1 - r * r) * SQ2;
      const thL = TAU * fL / sr, thR = TAU * Math.min(fR, 0.49 * sr) / sr, i = k - 1;
      this.c1L[i] = 2 * r * Math.cos(thL); this.c2L[i] = -r * r; this.gL[i] = gq * Math.sin(thL);
      this.c1R[i] = 2 * r * Math.cos(thR); this.c2R[i] = -r * r; this.gR[i] = gq * Math.sin(thR);
      s2 += amp * amp;
    }
    this.suma2 = s2;
  }
  ctl(v) {
    const k = this.key;
    if (k[0] !== v.pitch || k[1] !== v.inharm || k[2] !== v.decay || k[3] !== v.bright + 7 * v.width) { k[0] = v.pitch; k[1] = v.inharm; k[2] = v.decay; k[3] = v.bright + 7 * v.width; this.coefs(v); }
    this.prate = v.rate / this.sr;
    const P0 = this.prate * 0.59 * this.suma2;
    this.normT = 1.75 / Math.sqrt(Math.max(P0, 1.2e-4));
    for (let i = 0; i < MN; i++) { // anti-dénormalisés
      if (this.y1L[i] < 1e-18 && this.y1L[i] > -1e-18) this.y1L[i] = 0; if (this.y2L[i] < 1e-18 && this.y2L[i] > -1e-18) this.y2L[i] = 0;
      if (this.y1R[i] < 1e-18 && this.y1R[i] > -1e-18) this.y1R[i] = 0; if (this.y2R[i] < 1e-18 && this.y2R[i] > -1e-18) this.y2R[i] = 0;
    }
  }
  run(oL, oR, a, b) {
    const rand = this.rand, dg = this.dg, prate = this.prate, c1L = this.c1L, c2L = this.c2L, gL = this.gL, c1R = this.c1R, c2R = this.c2R, gR = this.gR;
    const y1L = this.y1L, y2L = this.y2L, y1R = this.y1R, y2R = this.y2R, width = this.v.width;
    let g = this.g, ex = this.ex, hitIn = this.hitIn;
    for (let i = a; i < b; i++) {
      let hit = false;
      if (hitIn > 0) { if (--hitIn === 0) hit = true; } else if (rand() < prate) hit = true;
      if (hit) { const u = rand(); ex = 0.25 + 0.75 * u * u; const p = 0.5 + (rand() - 0.5) * width; this.pl = Math.cos(p * Math.PI / 2) * SQ2; this.pr = Math.sin(p * Math.PI / 2) * SQ2; }
      let e = 0; if (ex > 1e-3) { e = gauss(rand) * ex; ex *= 0.7; }
      const eL = e * this.pl, eR = e * this.pr; let l = 0, r = 0;
      for (let k = 0; k < MN; k++) {
        const yl = gL[k] * eL + c1L[k] * y1L[k] + c2L[k] * y2L[k]; y2L[k] = y1L[k]; y1L[k] = yl; l += yl;
        const yr = gR[k] * eR + c1R[k] * y1R[k] + c2R[k] * y2R[k]; y2R[k] = y1R[k]; y1R[k] = yr; r += yr;
      }
      g += dg; oL[i] = lim(l * g); oR[i] = lim(r * g);
    }
    this.g = g; this.ex = ex; this.hitIn = hitIn;
  }
}

// =====================================================================================================================
// 11. DRONE INDUSTRIEL : amas de 3 dents de scie + 2 impulsions (PWM) désaccordées (PolyBLEP) + bruit grave → filtre passe-bas
//     résonant (Q 2,2) dont la coupure oscille lentement → saturation tanh légère (le « grain » règle à la fois le bruit et la
//     saturation). `movement` : profondeur du balayage de filtre, du PWM et du désaccord ; R a ses propres modulations lentes.
// =====================================================================================================================
const INDUSTRIAL_PARAMS = [
  LEVEL(-15), WIDTH(0.7),
  P('pitch', 'Hauteur', 25, 400, 55, { curve: 'exp', unit: 'Hz', hint: 'note' }),
  P('detune', 'Désaccord', 0, 80, 22, { unit: 'cents' }),
  P('grit', 'Grain (bruit + saturation)', 0, 1, 0.45),
  P('filter', 'Filtre', 120, 9000, 1100, { curve: 'exp', unit: 'Hz' }),
  P('movement', 'Mouvement', 0, 1, 0.4),
];
const IND_OFF = [-1, 1, 0, -0.5, 0.5], IND_AMP = [0.42, 0.42, 0.42, 0.28, 0.28], IND_WD = [1, -1, 0.6, -0.5, 0.8];
class Industrial extends Base {
  constructor(sr, seed) {
    super(sr, seed, INDUSTRIAL_PARAMS, 11);
    const r = this.rand, csr = sr / CTL;
    this.phL = new Float64Array(5); this.phR = new Float64Array(5); this.dt = new Float64Array(5);
    for (let k = 0; k < 5; k++) { this.phL[k] = r(); this.phR[k] = this.phL[k]; }
    this.lfL = new SlowRand(r, csr, 0.09); this.lfR = new SlowRand(r, csr, 0.11); this.pwL = new SlowRand(r, csr, 0.4); this.pwR = new SlowRand(r, csr, 0.33); this.ld = new SlowRand(r, csr, 0.17);
    this.fL = new Biquad(); this.fR = new Biquad(); this.nL = 0; this.nR = 0; this.pws = new Float64Array([0.5, 0.5, 0.5, 0.5]);
    this.dr = 1; this.cmp = 1; this.gn = 0;
    this.normT = 1.08;
  }
  clear() { this.fL.reset(); this.fR.reset(); this.nL = this.nR = 0; }
  ctl(v) {
    const sr = this.sr, cents = v.detune * (1 + 0.25 * v.movement * this.ld.next());
    for (let k = 0; k < 5; k++) this.dt[k] = clamp(v.pitch * 2 ** (IND_OFF[k] * cents / 1200) / sr, 1e-6, 0.45);
    const mv = v.movement, l1 = this.lfL.next(), fc1 = clamp(v.filter * 2 ** (mv * 1.3 * l1), 40, sr * 0.42), fc2 = clamp(v.filter * 2 ** (mv * 1.3 * ((1 - v.width) * l1 + v.width * this.lfR.next())), 40, sr * 0.42);
    this.fL.set('lp', fc1, 2.2, 0, sr); this.fR.set('lp', fc2, 2.2, 0, sr);
    const a = this.pwL.next(), b = this.pwR.next();
    const pws = this.pws; pws[0] = 0.5 + 0.38 * mv * a; pws[1] = 0.5 - 0.38 * mv * a; const bm = (1 - v.width) * a + v.width * b; pws[2] = 0.5 + 0.38 * mv * bm; pws[3] = 0.5 - 0.38 * mv * bm;
    this.gn = v.grit * 0.9; this.dr = 0.8 + 3.2 * v.grit; this.cmp = 0.95 / (0.55 + 0.4 * v.grit);
  }
  run(oL, oR, a, b) {
    const rand = this.rand, wc = this.wc, ws = this.ws, dg = this.dg, dt = this.dt, phL = this.phL, phR = this.phR, gn = this.gn, dr = this.dr, cmp = this.cmp, wdt = this.v.width * 0.006;
    const pws = this.pws;
    let g = this.g, nL = this.nL, nR = this.nR;
    for (let i = a; i < b; i++) {
      let l = 0, r = 0;
      for (let k = 0; k < 5; k++) {
        const d = dt[k], dr_ = d * (1 + wdt * IND_WD[k]); let p = phL[k] + d; if (p >= 1) p -= 1; phL[k] = p; let q = phR[k] + dr_; if (q >= 1) q -= 1; phR[k] = q;
        if (k < 3) { l += (2 * p - 1 - blep(p, d)) * IND_AMP[k]; r += (2 * q - 1 - blep(q, dr_)) * IND_AMP[k]; }
        else {
          const wl = pws[k - 3], wr = pws[k - 1]; let tl = p - wl, tr = q - wr; if (tl < 0) tl += 1; if (tr < 0) tr += 1;
          l += ((p < wl ? 1 : -1) + blep(p, d) - blep(tl, d)) * IND_AMP[k]; r += ((q < wr ? 1 : -1) + blep(q, dr_) - blep(tr, dr_)) * IND_AMP[k];
        }
      }
      const x = gauss(rand), y = gauss(rand);
      nL += 0.12 * (x - nL); nR += 0.12 * ((wc * x + ws * y) - nR);
      l += gn * nL * 1.6; r += gn * nR * 1.6;
      const fl = Math.tanh(dr * this.fL.process(l)) * cmp, fr = Math.tanh(dr * this.fR.process(r)) * cmp;
      g += dg; oL[i] = lim(fl * g); oR[i] = lim(fr * g);
    }
    this.g = g; this.nL = nL; this.nR = nR;
  }
}

// =====================================================================================================================
// 12. GRONDEMENT : sous-graves 20–70 Hz. Couche A : brun à bande limitée (intégrateur à fuite → passe-bas 4e ordre à 1,7·f
//     → passe-haut 14 Hz) ; couche B : 4 sinus désaccordés (f, 1,012 f, 1,5 f, 2 f) qui battent ; modulation d'amplitude lente
//     (`depth`, vitesse et vacillement de hauteur selon `movement`, R en partie indépendant) ; `harmonics` : mise en forme
//     (tanh + terme pair) qui fait apparaître 2f, 3f… audibles sur petits haut-parleurs ; bloqueur de continu final.
// =====================================================================================================================
const RUMBLE_PARAMS = [
  LEVEL(-14), WIDTH(0.6),
  P('frequency', 'Fréquence', 20, 70, 38, { curve: 'exp', unit: 'Hz' }),
  P('depth', 'Profondeur de modulation', 0, 1, 0.6),
  P('movement', 'Mouvement', 0, 1, 0.4),
  P('harmonics', 'Harmoniques', 0, 1, 0.35),
];
const RUM_R = [1, 1.012, 1.5, 2.0], RUM_A = [1, 0.8, 0.35, 0.2], RUM_W = [1.9, 2.7, 1.1, 2.3];
class Rumble extends Base {
  constructor(sr, seed) {
    super(sr, seed, RUMBLE_PARAMS, 12);
    const r = this.rand, csr = sr / CTL;
    this.pL = new Float64Array(4); this.pR = new Float64Array(4); this.inc = new Float64Array(4);
    for (let k = 0; k < 4; k++) { this.pL[k] = r() * TAU; this.pR[k] = this.pL[k]; }
    this.yl = 0; this.yr = 0; this.rho = Math.exp(-TAU * 6 / sr);
    this.lpL1 = new Biquad(); this.lpL2 = new Biquad(); this.lpR1 = new Biquad(); this.lpR2 = new Biquad(); this.hpL = new Biquad(); this.hpR = new Biquad();
    this.dcL = new DCBlock(sr, 10); this.dcR = new DCBlock(sr, 10);
    this.aL1 = new SlowRand(r, csr, 0.3); this.aL2 = new SlowRand(r, csr, 0.9); this.aR1 = new SlowRand(r, csr, 0.3); this.aR2 = new SlowRand(r, csr, 0.9); this.wob = new SlowRand(r, csr, 0.5);
    this.amL = 1; this.amR = 1; this.damL = 0; this.damR = 0; this.hk = 0; this.fk = -1; this.wph = new Float64Array(4);
    this.normT = 0.148;
  }
  clear() { this.yl = this.yr = 0; this.lpL1.reset(); this.lpL2.reset(); this.lpR1.reset(); this.lpR2.reset(); this.hpL.reset(); this.hpR.reset(); this.dcL.reset(); this.dcR.reset(); }
  init() { this.amL = this.amR = 1; this.damL = this.damR = 0; this.first = true; }
  ctl(v) {
    const sr = this.sr, mv = v.movement, f = v.frequency * (1 + 0.06 * mv * this.wob.next());
    for (let k = 0; k < 4; k++) this.inc[k] = TAU * f * RUM_R[k] / sr;
    if (Math.abs(v.frequency - this.fk) > 1e-3 * this.fk) {
      this.fk = v.frequency; const fc = clamp(v.frequency * 1.7, 20, sr * 0.4);
      this.lpL1.set('lp', fc, 0.62, 0, sr); this.lpL2.set('lp', fc, 0.9, 0, sr); copyCoef(this.lpR1, this.lpL1); copyCoef(this.lpR2, this.lpL2);
      this.hpL.set('hp', 14, 0.707, 0, sr); copyCoef(this.hpR, this.hpL);
    }
    const rate = 0.1 + 1.1 * mv; this.aL1.setHz(rate); this.aL2.setHz(rate * 2.9); this.aR1.setHz(rate * 1.07); this.aR2.setHz(rate * 3.1);
    const dp = v.depth, w = v.width;
    const mL = 0.5 + 0.5 * (0.65 * this.aL1.next() + 0.35 * this.aL2.next()), mR = 0.5 + 0.5 * (0.65 * this.aR1.next() + 0.35 * this.aR2.next());
    const comp = 1 / (1 - 0.4 * dp), tL = (1 - dp * 0.92 * mL) * comp, tR = (1 - dp * 0.92 * ((1 - w) * mL + w * mR)) * comp;
    if (this.first) { this.amL = tL; this.amR = tR; this.damL = this.damR = 0; this.first = false; } else { this.damL = (tL - this.amL) / CTL; this.damR = (tR - this.amR) / CTL; }
    this.hk = v.harmonics; for (let k = 0; k < 4; k++) this.wph[k] = w * RUM_W[k];
  }
  run(oL, oR, a, b) {
    const rand = this.rand, wc = this.wc, ws = this.ws, dg = this.dg, rho = this.rho, pL = this.pL, pR = this.pR, inc = this.inc, hk = this.hk, damL = this.damL, damR = this.damR, wph = this.wph;
    let g = this.g, yl = this.yl, yr = this.yr, amL = this.amL, amR = this.amR;
    for (let i = a; i < b; i++) {
      const x = gauss(rand), y = gauss(rand);
      yl = x + rho * yl; yr = wc * x + ws * y + rho * yr;
      let sl = 0, sr_ = 0;
      for (let k = 0; k < 4; k++) { pL[k] += inc[k]; if (pL[k] > TAU) pL[k] -= TAU; pR[k] += inc[k]; if (pR[k] > TAU) pR[k] -= TAU; sl += Math.sin(pL[k]) * RUM_A[k]; sr_ += Math.sin(pR[k] + wph[k]) * RUM_A[k]; }
      const nl = this.hpL.process(this.lpL2.process(this.lpL1.process(yl))) * 0.55, nr = this.hpR.process(this.lpR2.process(this.lpR1.process(yr))) * 0.55;
      amL += damL; amR += damR;
      let l = (nl + sl * 0.38) * amL, r = (nr + sr_ * 0.38) * amR;
      if (hk > 0) { l = l + hk * (Math.tanh(2.2 * l) * 0.9 + 0.32 * l * l - l); r = r + hk * (Math.tanh(2.2 * r) * 0.9 + 0.32 * r * r - r); }
      l = this.dcL.process(l); r = this.dcR.process(r);
      g += dg; oL[i] = lim(l * g); oR[i] = lim(r * g);
    }
    this.g = g; this.yl = yl; this.yr = yr; this.amL = amL; this.amR = amR;
  }
}

reg('feedback', 'Larsen', 'tonal', FEEDBACK_PARAMS, Feedback);
reg('metal', 'Métal résonant', 'texture', METAL_PARAMS, Metal);
reg('industrial', 'Drone industriel', 'tonal', INDUSTRIAL_PARAMS, Industrial);
reg('rumble', 'Grondement', 'texture', RUMBLE_PARAMS, Rumble);

// =====================================================================================================================
// 13. BRUIT SATURÉ : bruit blanc → passe-bas 1,8 kHz (structure) → rafales (porte aléatoire à fondus de 2 ms, `density` = part du
//     temps où le bruit passe) → gain `drive` (0…36 dB) → mélange écrêtage dur / repli triangulaire (`fold`, entrée ×(1 + 2,5·fold))
//     → passe-bas de timbre (300 Hz … 12 kHz). Niveau normalisé analytiquement (RMS d'un gaussien écrêté, énergie passant le timbre).
// =====================================================================================================================
const DIST_PARAMS = [
  LEVEL(-16), WIDTH(0.6),
  P('drive', 'Saturation', 0, 36, 18, { unit: 'dB' }),
  P('fold', 'Repli (foldback)', 0, 1, 0.35),
  P('tone', 'Timbre', 0, 1, 0.55),
  P('density', 'Densité des rafales', 0.05, 1, 0.8),
];
/** Φ(x) de la loi normale (Abramowitz–Stegun 7.1.26) */
const normCdf = (x) => {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / SQ2), y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x / 2);
  return 0.5 * (1 + (x < 0 ? -y : y));
};
/** RMS d'un gaussien d'écart-type σ écrêté à ±1 */
const clipRms = (sg) => {
  const a = 1 / sg, Pa = normCdf(a), phi = Math.exp(-a * a / 2) / Math.sqrt(TAU);
  return Math.sqrt(Math.max(1e-9, sg * sg * ((2 * Pa - 1) - 2 * a * phi) + 2 * (1 - Pa)));
};
const foldTri = (z) => { const u = (z + 1) * 0.25; return 4 * Math.abs(u - Math.floor(u + 0.5)) - 1; };
class DistNoise extends Base {
  constructor(sr, seed) {
    super(sr, seed, DIST_PARAMS, 13);
    this.preL = new Biquad(); this.preR = new Biquad(); this.toL = new Biquad(); this.toR = new Biquad();
    this.preL.set('lp', 1800, 0.707, 0, sr); copyCoef(this.preR, this.preL);
    this.tmpT = new Biquad(); this.ft = -1;
    this.on = true; this.left = 0; this.gg = 1; this.G = 8; this.fold = 0.35; this.duty = 0.8;
    this.renorm();
  }
  onSet(id) { if (id !== 'level' && id !== 'width') this.renorm(); }
  renorm() {
    const p = this.p, sr = this.sr, pre = this.preL, t = this.tmpT;
    t.set('lp', 300 * 2 ** (5.3 * p.tone), 0.8, 0, sr);
    const vPre = varGain(sr, (c) => bqMag2(pre, c)), vTone = varGain(sr, (c) => bqMag2(pre, c) * bqMag2(t, c));
    const rc = clipRms(Math.sqrt(vPre) * dbToLin(p.drive)), f = p.fold;
    this.normT = 1.36 / (Math.sqrt(((1 - f) * rc * rc + f * 0.34) * vTone / vPre) * Math.sqrt(p.density));
  }
  clear() { this.preL.reset(); this.preR.reset(); this.toL.reset(); this.toR.reset(); this.gg = 1; this.left = 0; this.on = true; }
  ctl(v) {
    const fc = 300 * 2 ** (5.3 * v.tone);
    if (Math.abs(fc - this.ft) > 2e-3 * this.ft) { this.ft = fc; this.toL.set('lp', fc, 0.8, 0, this.sr); copyCoef(this.toR, this.toL); }
    this.G = dbToLin(v.drive); this.fold = v.fold; this.duty = v.density;
  }
  run(oL, oR, a, b) {
    const rand = this.rand, wc = this.wc, ws = this.ws, dg = this.dg, G = this.G, fold = this.fold, F = 1 + 2.5 * fold, duty = this.duty, sr = this.sr;
    let g = this.g, left = this.left, on = this.on, gg = this.gg;
    for (let i = a; i < b; i++) {
      if (duty >= 0.999) { on = true; left = 1e9; }
      else if (--left <= 0) { on = !on; const mean = 0.03 * sr * (on ? 1 : (1 - duty) / duty); left = Math.max(8, -Math.log(1e-9 + rand()) * mean); }
      gg += ((on ? 1 : 0) - gg) * 0.011;
      const x = gauss(rand), y = gauss(rand);
      const ul = this.preL.process(x) * G * gg, ur = this.preR.process(wc * x + ws * y) * G * gg;
      const yl = (1 - fold) * (ul > 1 ? 1 : ul < -1 ? -1 : ul) + fold * foldTri(ul * F), yr = (1 - fold) * (ur > 1 ? 1 : ur < -1 ? -1 : ur) + fold * foldTri(ur * F);
      g += dg; oL[i] = lim(this.toL.process(yl) * g); oR[i] = lim(this.toR.process(yr) * g);
    }
    this.g = g; this.left = left; this.on = on; this.gg = gg;
  }
}

// =====================================================================================================================
// 14. BRUIT GRANULAIRE : flux de Poisson de grains fenêtrés (Hann) de `size` ms (±40 %), hauteur = centre · 2^(±2·spread octaves).
//     Chaque grain mélange (puissance constante) un sinus (oscillateur à rotation) et un bruit passe-bas dont la coupure suit
//     la hauteur du grain ; `tonality` règle le mélange ; position stéréo aléatoire de largeur `width`. 64 grains simultanés max.
//     viz() renvoie les derniers grains lancés (instant, taille, hauteur, position).
// =====================================================================================================================
const GRAIN_PARAMS = [
  LEVEL(-16), WIDTH(0.8),
  P('size', 'Taille des grains', 2, 150, 28, { curve: 'exp', unit: 'ms' }),
  P('density', 'Densité', 4, 400, 70, { curve: 'exp', unit: '/s' }),
  P('pitch', 'Hauteur centrale', 80, 4000, 700, { curve: 'exp', unit: 'Hz', hint: 'note' }),
  P('spread', 'Dispersion de hauteur', 0, 1, 0.5),
  P('tonality', 'Tonalité (bruit ↔ sinus)', 0, 1, 0.35),
];
const GMAX = 64, WT = 1024;
class Granular extends Base {
  constructor(sr, seed) {
    super(sr, seed, GRAIN_PARAMS, 14);
    this.win = new Float64Array(WT + 1); for (let i = 0; i <= WT; i++) this.win[i] = 0.5 - 0.5 * Math.cos(TAU * i / WT);
    const A = () => new Float64Array(GMAX);
    this.pos = A(); this.len = A(); this.wi = A(); this.sn = A(); this.cs = A(); this.rs = A(); this.rc = A(); this.amp = A(); this.pl = A(); this.pr = A();
    this.na = A(); this.ny = A(); this.nk = A(); this.sk = A();
    this.n = 0; this.next = 0; this.recent = new Float32Array(12 * 4); this.rw = 0; this.t = 0;
    this.size = 28; this.dens = 70; this.pitch = 700; this.spread = 0.5; this.tonal = 0.35; this.normT = 1.0;
  }
  clear() { this.n = 0; this.next = 0; }
  init() { this.next = 0; this.t = 0; }
  ctl(v) {
    this.size = v.size; this.dens = v.density; this.pitch = v.pitch; this.spread = v.spread; this.tonal = v.tonality;
    const P0 = 0.219 * v.density * v.size * 0.001;
    this.normT = 1 / Math.sqrt(Math.max(P0, 0.004));
  }
  spawn() {
    if (this.n >= GMAX) return;
    const r = this.rand, sr = this.sr, j = this.n++;
    const len = Math.max(10, this.size * 0.001 * sr * (0.6 + 0.8 * r()));
    const f = clamp(this.pitch * 2 ** ((r() * 2 - 1) * this.spread * 2), 30, sr * 0.4), w = TAU * f / sr, ph = r() * TAU;
    const pan = 0.5 + (r() - 0.5) * this.v.width, t = this.tonal;
    this.pos[j] = 0; this.len[j] = len; this.wi[j] = WT / len; this.sn[j] = Math.sin(ph); this.cs[j] = Math.cos(ph); this.rs[j] = Math.sin(w); this.rc[j] = Math.cos(w);
    this.amp[j] = 0.5 + 0.5 * r(); this.pl[j] = Math.cos(pan * Math.PI / 2) * SQ2; this.pr[j] = Math.sin(pan * Math.PI / 2) * SQ2;
    const a = 1 - Math.exp(-TAU * Math.min(2 * f, sr * 0.45) / sr); this.na[j] = a; this.ny[j] = 0;
    this.nk[j] = Math.sqrt(1 - t) / Math.sqrt(a / (2 - a)); this.sk[j] = Math.sqrt(t) * SQ2;
    const k = this.rw * 4; this.recent[k] = this.t; this.recent[k + 1] = len / sr * 1000; this.recent[k + 2] = f; this.recent[k + 3] = pan; this.rw = (this.rw + 1) % 12;
  }
  run(oL, oR, a, b) {
    const rand = this.rand, dg = this.dg, sr = this.sr, win = this.win;
    let g = this.g, next = this.next;
    for (let i = a; i < b; i++) {
      next -= 1;
      while (next <= 0) { this.spawn(); next += -Math.log(1e-9 + rand()) * sr / this.dens; }
      let l = 0, r = 0;
      for (let j = 0; j < this.n; j++) {
        const p = this.pos[j];
        if (p >= this.len[j]) { const e = --this.n; if (j !== e) { this.pos[j] = this.pos[e]; this.len[j] = this.len[e]; this.wi[j] = this.wi[e]; this.sn[j] = this.sn[e]; this.cs[j] = this.cs[e]; this.rs[j] = this.rs[e]; this.rc[j] = this.rc[e]; this.amp[j] = this.amp[e]; this.pl[j] = this.pl[e]; this.pr[j] = this.pr[e]; this.na[j] = this.na[e]; this.ny[j] = this.ny[e]; this.nk[j] = this.nk[e]; this.sk[j] = this.sk[e]; } j--; continue; }
        const w = win[(p * this.wi[j]) | 0] * this.amp[j];
        const s = this.sn[j], c = this.cs[j]; this.sn[j] = s * this.rc[j] + c * this.rs[j]; this.cs[j] = c * this.rc[j] - s * this.rs[j];
        const ny = this.ny[j] + this.na[j] * (gauss(rand) - this.ny[j]); this.ny[j] = ny;
        const v = w * (this.nk[j] * ny + this.sk[j] * s);
        l += v * this.pl[j]; r += v * this.pr[j]; this.pos[j] = p + 1;
      }
      g += dg; oL[i] = lim(l * g); oR[i] = lim(r * g);
    }
    this.g = g; this.next = next; this.t += (b - a) / sr;
  }
  viz() {
    const out = [];
    for (let i = 0; i < 12; i++) { const k = ((this.rw + i) % 12) * 4; if (this.recent[k + 1] > 0) out.push({ t: this.recent[k], ms: this.recent[k + 1], hz: this.recent[k + 2], pan: this.recent[k + 3] }); }
    return { grains: out, active: this.n };
  }
}

// =====================================================================================================================
// 15. IMPULSIONS : impulsions de Poisson (intervalle = T·(regularity + (1 − regularity)·Exp(1)) : 0 = Poisson pur, 1 = métronome),
//     amplitude aléatoire 0,4–1, polarité tirée avec P(+) = (1 + polarity)/2, envoyées aux deux canaux (probabilité 1 − width) ou à
//     un seul ; chaque canal traverse un passe-bande résonant (Q jusqu'à 80 : sonne comme un ping). Niveau normalisé par l'énergie
//     de la réponse impulsionnelle (avec plancher sur le pic pour les cadences très lentes).
// =====================================================================================================================
const IMPULSE_PARAMS = [
  LEVEL(-16), WIDTH(0.6),
  P('rate', 'Cadence', 0.5, 300, 9, { curve: 'exp', unit: '/s' }),
  P('freq', 'Fréquence de résonance', 80, 9000, 900, { curve: 'exp', unit: 'Hz', hint: 'note' }),
  P('q', 'Résonance (Q)', 0.7, 80, 9, { curve: 'exp' }),
  P('regularity', 'Régularité', 0, 1, 0.3),
  P('polarity', 'Polarité', -1, 1, 0, {}),
];
class Impulses extends Base {
  constructor(sr, seed) {
    super(sr, seed, IMPULSE_PARAMS, 15);
    this.fL = new Biquad(); this.fR = new Biquad(); this.tmp = new Biquad();
    this.until = 0; this.xl = 0; this.xr = 0; this.rate = 9; this.reg = 0.3; this.pol = 0; this.fk = -1;
    this.renorm();
  }
  onSet(id) { if (id === 'rate' || id === 'freq' || id === 'q') this.renorm(); }
  renorm() {
    const p = this.p, t = this.tmp; t.set('bp', p.freq, p.q, 0, this.sr);
    const e = varGain(this.sr, (c) => bqMag2(t, c)), pm = p.rate / this.sr * 0.52 * e, pk = t.b0 * t.b0;
    this.normT = 2.0 / Math.sqrt(pm + 0.02 * pk);
  }
  clear() { this.fL.reset(); this.fR.reset(); this.until = 0; }
  init() { this.until = Math.round(0.02 * this.sr); }
  ctl(v) {
    const k = v.freq * 1e3 + v.q;
    if (Math.abs(k - this.fk) > 1e-4 * this.fk) {
      this.fk = k; this.fL.set('bp', v.freq, v.q, 0, this.sr); this.fR.set('bp', v.freq * (1 + 0.06 * v.width), v.q, 0, this.sr);
    }
    this.rate = v.rate; this.reg = v.regularity; this.pol = v.polarity;
  }
  run(oL, oR, a, b) {
    const rand = this.rand, dg = this.dg, sr = this.sr, width = this.v.width;
    let g = this.g, until = this.until;
    for (let i = a; i < b; i++) {
      let xl = 0, xr = 0;
      if (--until <= 0) {
        const amp = 0.4 + 0.6 * rand(), sgn = rand() < (1 + this.pol) * 0.5 ? 1 : -1, x = amp * sgn;
        const both = rand() >= width, toL = both || rand() < 0.5;
        if (toL) xl = x; if (both || !toL) xr = x;
        until = Math.max(1, (this.reg + (1 - this.reg) * -Math.log(1e-9 + rand())) * sr / this.rate);
      }
      g += dg; oL[i] = lim(this.fL.process(xl) * g); oR[i] = lim(this.fR.process(xr) * g);
    }
    this.g = g; this.until = until;
  }
}

// =====================================================================================================================
// 16. CHAOS : système chaotique → oscillateur FM. `system` : Lorenz (RK4, ρ = 10 + 30·chaos : point fixe sous ≈ 0,5 → tonalité
//     stable ; chaotique au-dessus ; dt = 0,6·rate/sr) ou application logistique (r = 3,2 + 0,79·chaos, `rate` itérations/s,
//     interpolation en cosinus). Les 3 variables normalisées pilotent : hauteur de la porteuse (± 1,2 octave · fmdepth),
//     rapport du modulateur (1…2,5) et indice FM (jusqu'à 4·fmdepth). Une trajectoire par canal, mélangées selon la largeur.
// =====================================================================================================================
const CHAOS_PARAMS = [
  LEVEL(-16), WIDTH(0.6),
  PCHOICE('system', 'Système', ['Lorenz', 'Logistique'], 0),
  P('chaos', 'Quantité de chaos', 0, 1, 0.75),
  P('rate', 'Vitesse', 0.2, 2000, 30, { curve: 'exp', unit: 'Hz' }),
  P('pitch', 'Hauteur de base', 40, 2000, 180, { curve: 'exp', unit: 'Hz', hint: 'note' }),
  P('fmdepth', 'Profondeur FM', 0, 1, 0.5),
];
const LZ_S = 10, LZ_B = 8 / 3;
class Chaos extends Base {
  constructor(sr, seed) {
    super(sr, seed, CHAOS_PARAMS, 16);
    const r = this.rand;
    this.st = new Float64Array(6); this.lg = new Float64Array(6); this.ph = new Float64Array(4); this.k = new Float64Array(8);
    this.reseed();
    this.lph = 0; this.rho = 30; this.dt = 0.001; this.sub = 1; this.lr = 3.9; this.linc = 0.001; this.sys = 0; this.fd = 0.5; this.pitch = 180;
    this.nxL = 0; this.nyL = 0; this.nzL = 0; this.nxR = 0; this.nyR = 0; this.nzR = 0; this.normT = 0.9;
  }
  reseed() {
    const r = this.rand;
    this.st[0] = 1 + r(); this.st[1] = 1 + r(); this.st[2] = 20 + 5 * r(); this.st[3] = -1 - r(); this.st[4] = 1 + r(); this.st[5] = 24 + 5 * r();
    this.lg[0] = 0.3 + 0.4 * r(); this.lg[1] = 0.3 + 0.4 * r(); this.lg[2] = 0.3 + 0.4 * r(); this.lg[3] = 0.2 + 0.5 * r(); this.lg[4] = 0.2 + 0.5 * r(); this.lg[5] = 0.2 + 0.5 * r();
    for (let i = 0; i < 4; i++) this.ph[i] = r() * TAU;
  }
  clear() { this.reseed(); this.lph = 0; }
  /** Un pas RK4 de Lorenz sur st[o..o+2] */
  lorenz(o, dt) {
    const s = this.st, x = s[o], y = s[o + 1], z = s[o + 2], rho = this.rho;
    const dx1 = LZ_S * (y - x), dy1 = x * (rho - z) - y, dz1 = x * y - LZ_B * z;
    const x2 = x + 0.5 * dt * dx1, y2 = y + 0.5 * dt * dy1, z2 = z + 0.5 * dt * dz1;
    const dx2 = LZ_S * (y2 - x2), dy2 = x2 * (rho - z2) - y2, dz2 = x2 * y2 - LZ_B * z2;
    const x3 = x + 0.5 * dt * dx2, y3 = y + 0.5 * dt * dy2, z3 = z + 0.5 * dt * dz2;
    const dx3 = LZ_S * (y3 - x3), dy3 = x3 * (rho - z3) - y3, dz3 = x3 * y3 - LZ_B * z3;
    const x4 = x + dt * dx3, y4 = y + dt * dy3, z4 = z + dt * dz3;
    const dx4 = LZ_S * (y4 - x4), dy4 = x4 * (rho - z4) - y4, dz4 = x4 * y4 - LZ_B * z4;
    s[o] = x + dt / 6 * (dx1 + 2 * dx2 + 2 * dx3 + dx4); s[o + 1] = y + dt / 6 * (dy1 + 2 * dy2 + 2 * dy3 + dy4); s[o + 2] = z + dt / 6 * (dz1 + 2 * dz2 + 2 * dz3 + dz4);
  }
  ctl(v) {
    const sr = this.sr; this.sys = this.p.system; this.fd = v.fmdepth; this.pitch = v.pitch;
    this.rho = 10 + 30 * v.chaos; const dt = v.rate * 0.6 / sr; this.sub = Math.max(1, Math.ceil(dt / 0.04)); this.dt = dt / this.sub;
    this.lr = 3.2 + 0.79 * v.chaos; this.linc = clamp(v.rate / sr, 1e-6, 0.5);
    const s = this.st; // garde-fou : un état qui sortirait de l'attracteur est ré-amorcé
    for (let i = 0; i < 6; i++) if (!(Math.abs(s[i]) < 200)) { this.reseed(); break; }
  }
  run(oL, oR, a, b) {
    const dg = this.dg, wc = this.wc, ws = this.ws, fd = this.fd, pitch = this.pitch, sr = this.sr, ph = this.ph, st = this.st, lg = this.lg, sys = this.sys;
    let g = this.g, lph = this.lph;
    for (let i = a; i < b; i++) {
      let xl, yl, zl, xr, yr, zr;
      if (sys === 0) {
        for (let q = 0; q < this.sub; q++) { this.lorenz(0, this.dt); this.lorenz(3, this.dt); }
        xl = st[0] / 20; yl = st[1] / 26; zl = (st[2] - 25) / 18; xr = st[3] / 20; yr = st[4] / 26; zr = (st[5] - 25) / 18;
      } else {
        lph += this.linc;
        if (lph >= 1) { lph -= 1; const r = this.lr; lg[2] = lg[1]; lg[1] = lg[0]; lg[0] = r * lg[0] * (1 - lg[0]); lg[5] = lg[4]; lg[4] = lg[3]; lg[3] = r * lg[3] * (1 - lg[3]); if (lg[0] < 1e-4 || lg[0] > 0.9999) lg[0] = 0.37; if (lg[3] < 1e-4 || lg[3] > 0.9999) lg[3] = 0.61; }
        const u = 0.5 - 0.5 * Math.cos(Math.PI * lph);
        xl = (lg[1] + (lg[0] - lg[1]) * u) * 2 - 1; yl = (lg[2] + (lg[1] - lg[2]) * u) * 2 - 1; zl = yl;
        xr = (lg[4] + (lg[3] - lg[4]) * u) * 2 - 1; yr = (lg[5] + (lg[4] - lg[5]) * u) * 2 - 1; zr = yr;
      }
      const fcL = pitch * 2 ** (fd * 1.2 * xl), fcR = pitch * 2 ** (fd * 1.2 * xr);
      ph[0] += TAU * fcL / sr; if (ph[0] > TAU) ph[0] -= TAU; ph[1] += TAU * fcL * (1.75 + 0.75 * yl) / sr; if (ph[1] > TAU) ph[1] -= TAU;
      ph[2] += TAU * fcR / sr; if (ph[2] > TAU) ph[2] -= TAU; ph[3] += TAU * fcR * (1.75 + 0.75 * yr) / sr; if (ph[3] > TAU) ph[3] -= TAU;
      const l = Math.sin(ph[0] + 4 * fd * (0.55 + 0.45 * zl) * Math.sin(ph[1])), r0 = Math.sin(ph[2] + 4 * fd * (0.55 + 0.45 * zr) * Math.sin(ph[3]));
      const r = wc * l + ws * r0;
      g += dg; oL[i] = lim(l * SQ2 * 1.1 * g); oR[i] = lim(r * SQ2 * 1.1 * g);
      this.nxL = xl; this.nyL = yl; this.nzL = zl;
    }
    this.g = g; this.lph = lph;
  }
  viz() { return { x: this.nxL, y: this.nyL, z: this.nzL, system: this.sys }; }
}

reg('distnoise', 'Bruit saturé', 'texture', DIST_PARAMS, DistNoise);
reg('granularnoise', 'Bruit granulaire', 'texture', GRAIN_PARAMS, Granular);
reg('impulses', 'Impulsions', 'texture', IMPULSE_PARAMS, Impulses);
reg('chaos', 'Chaos', 'tonal', CHAOS_PARAMS, Chaos);

