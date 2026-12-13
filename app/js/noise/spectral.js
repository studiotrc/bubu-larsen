// SPECTRAL MANIPULATOR — vrai traitement STFT (fenêtres de 1024, recouvrement 75 %, latence ≈ 21 ms).
// Masque dessiné : 64 bandes réparties en échelle logarithmique de 40 Hz à 16 kHz, gain 0…2 par bande ; il MULTIPLIE réellement
// l'amplitude de chaque bin (interpolation linéaire entre bandes). Un test mesure l'énergie d'une bande effacée.
// Autres opérations : gel du spectre, étalement temporel, flou fréquentiel, décalage de bins, brouillage de phase, inclinaison.
import { P, PBOOL, clamp, lerp, TAU, rng } from './core.js';
import { FXNode } from './node.js';
import { STFT } from './stft.js';
import { DelayLine } from './core.js';

export const BANDS = 64, F_LO = 40, F_HI = 16000;
export const bandOfHz = (hz) => clamp(Math.log(hz / F_LO) / Math.log(F_HI / F_LO), 0, 1) * (BANDS - 1);
export const hzOfBand = (b) => F_LO * (F_HI / F_LO) ** (b / (BANDS - 1));
const N = 1024, HOP = 256;

class Spectral extends FXNode {
  constructor(def, sr, seed) {
    super(def, sr, seed); this.mask = new Float32Array(BANDS).fill(1); this.maskBin = new Float32Array(N / 2 + 1).fill(1); this.maskDirty = true;
    this.mag = [new Float64Array(N / 2 + 1), new Float64Array(N / 2 + 1)]; this.held = [new Float64Array(N / 2 + 1), new Float64Array(N / 2 + 1)]; this.hph = [new Float64Array(N / 2 + 1), new Float64Array(N / 2 + 1)]; this.tmp = new Float64Array(N / 2 + 1); this.sm = [new Float64Array(N / 2 + 1), new Float64Array(N / 2 + 1)];
    this.holdOn = false; this.cur = 0; this.q2 = null;
    this.st = [0, 1].map((ch) => new STFT(N, HOP, (re, im) => this.frame(ch, re, im)));
    this.dly = [new DelayLine(N + 8), new DelayLine(N + 8)];
  }
  /** Fixe le masque : tableau de BANDS gains (0…2). Appelable à tout moment. */
  setMask(arr) { for (let i = 0; i < BANDS; i++) this.mask[i] = clamp(+arr[i] || 0, 0, 2); this.maskDirty = true; }
  getMask() { return Float32Array.from(this.mask); }
  buildMaskBins() {
    const b = this.maskBin, sr = this.sr; for (let k = 0; k <= N / 2; k++) { const hz = k * sr / N; const x = bandOfHz(Math.max(hz, F_LO)); const i0 = Math.floor(x), i1 = Math.min(BANDS - 1, i0 + 1), f = x - i0; b[k] = hz < F_LO ? this.mask[0] : this.mask[i0] + (this.mask[i1] - this.mask[i0]) * f; }
    this.maskDirty = false;
  }
  frame(ch, re, im) {
    const q = this.q2, H = N / 2, mag = this.mag[ch], held = this.held[ch], sm = this.sm[ch];
    if (this.maskDirty) this.buildMaskBins();
    for (let k = 0; k <= H; k++) mag[k] = Math.hypot(re[k], im[k]);
    // phase
    const ph = this.tmp; for (let k = 0; k <= H; k++) ph[k] = Math.atan2(im[k], re[k]);
    // étalement temporel
    if (q.smear > 0.001) { const a = 1 - q.smear * 0.95; for (let k = 0; k <= H; k++) { sm[k] += (mag[k] - sm[k]) * (mag[k] > sm[k] ? Math.min(1, a * 2) : a); mag[k] = sm[k]; } } else for (let k = 0; k <= H; k++) sm[k] = mag[k];
    // gel
    if (q.freeze) { if (!this.holdOn) { held.set(mag); this.hph[ch].set(ph); this.holdOn = true; } for (let k = 0; k <= H; k++) { mag[k] = held[k]; this.hph[ch][k] += TAU * k * HOP / N; ph[k] = this.hph[ch][k]; } } else if (ch === 1 || true) this.holdOn = false;
    // flou fréquentiel
    const bw = Math.round(q.blur * 12); if (bw > 0) { const t = this.sm2 || (this.sm2 = new Float64Array(H + 1)); for (let k = 0; k <= H; k++) { let s = 0, c = 0; for (let d = -bw; d <= bw; d++) { const j = k + d; if (j >= 0 && j <= H) { s += mag[j]; c++; } } t[k] = s / c; } for (let k = 0; k <= H; k++) mag[k] = t[k]; }
    // décalage de bins
    const sh = Math.round(q.shift); if (sh !== 0) { const t = this.sm3 || (this.sm3 = new Float64Array(H + 1)); for (let k = 0; k <= H; k++) { const j = k - sh; t[k] = j >= 0 && j <= H ? mag[j] : 0; } for (let k = 0; k <= H; k++) mag[k] = t[k]; }
    // masque dessiné + inclinaison
    for (let k = 0; k <= H; k++) { const tilt = q.tilt !== 0 ? 2 ** (q.tilt * Math.log2(Math.max(k, 1) / 40) / 6.02 * 3) : 1; mag[k] *= this.maskBin[k] * tilt; }
    // brouillage de phase
    const sc = q.scramble; for (let k = 0; k <= H; k++) { const p = ph[k] + (this.r() * 2 - 1) * Math.PI * sc; re[k] = mag[k] * Math.cos(p); im[k] = mag[k] * Math.sin(p); if (k > 0 && k < H) { re[N - k] = re[k]; im[N - k] = -im[k]; } }
    im[0] = 0; im[H] = 0;
  }
  run(iL, iR, oL, oR, o, m, q) {
    this.q2 = q;
    for (let i = o; i < o + m; i++) {
      const xl = iL[i], xr = iR[i]; const wl = this.st[0].process(xl), wr = this.st[1].process(xr);
      this.dly[0].write(xl); this.dly[1].write(xr); const dl = this.dly[0].read(N), dr = this.dly[1].read(N);
      oL[i] = dl + (wl - dl) * q.mix; oR[i] = dr + (wr - dr) * q.mix;
    }
  }
  clear() { for (const s of this.st) s.reset(); for (const d of this.dly) d.reset(); for (const a of [...this.sm, ...this.held]) a.fill(0); this.holdOn = false; }
  viz() { return { mask: this.getMask(), mag: this.mag[0] }; }
}
export const SPECTRAL_FX = {
  spectral: { id: 'spectral', label: 'Spectral Manipulator', family: 'spectral',
    params: [P('smear', 'Étalement temporel', 0, 1, 0), P('blur', 'Flou fréquentiel', 0, 1, 0), P('shift', 'Décalage de bins', -40, 40, 0, { unit: 'bins' }), P('scramble', 'Brouillage de phase', 0, 1, 0), P('tilt', 'Inclinaison', -1, 1, 0), PBOOL('freeze', 'Geler le spectre', 0), P('mix', 'Dry / Wet', 0, 1, 1)],
    create: (sr, seed = 1) => new Spectral(Spectral.def || (Spectral.def = SPECTRAL_FX.spectral), sr, seed),
    intensity: (t) => ({ smear: lerp(0, 0.8, t), blur: lerp(0, 0.6, t), scramble: lerp(0, 0.8, t), shift: Math.round(lerp(0, 20, t)), mix: lerp(0.6, 1, t) }) },
};
export { Spectral };
