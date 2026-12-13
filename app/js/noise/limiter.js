// Limiteur de sortie réel (anticipation 2 ms) + mesures crête / RMS / réduction de gain.
// Garantie : |sortie| ≤ plafond — par le gain anticipé d'abord, puis par un écrêtage de sécurité (jamais atteint en pratique).
// Principe : gain cible = min(1, plafond/|x|) ; minimum glissant sur la fenêtre d'anticipation, moyenne glissante sur la même fenêtre
// (la sortie retardée d'une fenêtre est donc toujours sous le plafond), puis relâchement exponentiel.
import { dbToLin, clamp } from './core.js';

export class Limiter {
  constructor(sr = 48000, ceilingDb = -1, releaseMs = 120, lookMs = 2) {
    this.sr = sr; this.D = Math.max(8, Math.round(lookMs * 0.001 * sr)); this.N = this.D + 1;
    this.bufL = new Float32Array(this.D); this.bufR = new Float32Array(this.D);
    this.w = 0;
    this.dqIdx = new Int32Array(this.N + 2); this.dqVal = new Float64Array(this.N + 2); this.dh = 0; this.dt = 0; this.t = 0; // deque min glissant
    this.mring = new Float64Array(this.N).fill(1); this.msum = this.N; this.mw = 0;
    this.s = 1; this.setCeiling(ceilingDb); this.setRelease(releaseMs);
    this.peakL = 0; this.peakR = 0; this.rmsL = 0; this.rmsR = 0; this.gr = 1; this.kRms = 1 - Math.exp(-1 / (0.3 * sr)); this.kPk = Math.exp(-1 / (0.6 * sr));
    this.clipped = 0; // nombre d'échantillons touchés par l'écrêtage de sécurité (doit rester 0)
    this.enabled = true;
  }
  setCeiling(db) { this.ceil = dbToLin(clamp(db, -24, 0)); }
  setRelease(ms) { this.kr = 1 - Math.exp(-1 / (Math.max(5, ms) * 0.001 * this.sr)); }
  get latency() { return this.D; }
  reset() { this.bufL.fill(0); this.bufR.fill(0); this.mring.fill(1); this.msum = this.N; this.dh = this.dt = 0; this.s = 1; this.peakL = this.peakR = this.rmsL = this.rmsR = 0; this.gr = 1; }
  /** En place : L et R sont retardés de latency échantillons. */
  process(L, R, n) {
    const N = this.N, c = this.ceil, ix = this.dqIdx, vx = this.dqVal, M = this.N + 2;
    for (let i = 0; i < n; i++) {
      let xl = L[i], xr = R[i];
      if (xl !== xl) xl = 0; if (xr !== xr) xr = 0;
      const a = Math.max(Math.abs(xl), Math.abs(xr));
      const need = a > c ? c / a : 1;
      // minimum glissant sur N échantillons
      const t = this.t++;
      while (this.dt !== this.dh && vx[(this.dt - 1 + M) % M] >= need) this.dt = (this.dt - 1 + M) % M;
      ix[this.dt] = t; vx[this.dt] = need; this.dt = (this.dt + 1) % M;
      while (ix[this.dh] <= t - N) this.dh = (this.dh + 1) % M;
      const mn = vx[this.dh];
      // moyenne glissante du minimum
      this.msum += mn - this.mring[this.mw]; this.mring[this.mw] = mn; this.mw = (this.mw + 1) % N;
      let g = this.msum / N; if (g > 1) g = 1;
      // relâchement
      this.s = g < this.s ? g : this.s + (g - this.s) * this.kr; const gf = this.s < g ? this.s : g;
      // sortie retardée
      const dl = this.bufL[this.w], dr = this.bufR[this.w]; this.bufL[this.w] = xl; this.bufR[this.w] = xr; this.w = (this.w + 1) % this.D;
      let yl = this.enabled ? dl * gf : dl, yr = this.enabled ? dr * gf : dr;
      if (this.enabled) { const tol = c * 1.0001; if (yl > c) { if (yl > tol) this.clipped++; yl = c; } else if (yl < -c) { if (yl < -tol) this.clipped++; yl = -c; } if (yr > c) { if (yr > tol) this.clipped++; yr = c; } else if (yr < -c) { if (yr < -tol) this.clipped++; yr = -c; } }
      L[i] = yl; R[i] = yr;
      const al = yl < 0 ? -yl : yl, ar = yr < 0 ? -yr : yr;
      this.peakL = al > this.peakL ? al : this.peakL * this.kPk; this.peakR = ar > this.peakR ? ar : this.peakR * this.kPk;
      this.rmsL += (yl * yl - this.rmsL) * this.kRms; this.rmsR += (yr * yr - this.rmsR) * this.kRms; this.gr = gf;
    }
  }
  meters() { return { peakL: this.peakL, peakR: this.peakR, rmsL: Math.sqrt(this.rmsL), rmsR: Math.sqrt(this.rmsR), gr: this.gr }; }
}
