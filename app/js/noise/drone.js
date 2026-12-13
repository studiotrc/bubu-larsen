// INFINITE DRONE — transforme n'importe quel signal en nappe soutenue : la dernière tranche du son est capturée, bouclée en fondu
// enchaîné par 1 à 4 voix désaccordées (intervalles réglables), filtrée par une évolution lente, et maintenue à niveau constant
// (contrôle de gain automatique) : le drone tient indéfiniment sans grossir ni s'éteindre.
import { P, PBOOL, PCHOICE, clamp, lerp, TAU, Biquad, DCBlock } from './core.js';
import { FXNode } from './node.js';

const INTERVALS = [[0, -12, 7, 12], [0, -12, -5, 12], [0, -12, -24, 7], [0, 3, 7, 12], [0, 1, 6, 13]];
class Drone extends FXNode {
  constructor(def, sr, seed) {
    super(def, sr, seed); this.n = Math.round(sr * 3); this.ring = [new Float32Array(this.n), new Float32Array(this.n)]; this.cap = [new Float32Array(this.n), new Float32Array(this.n)];
    this.w = 0; this.filled = 0; this.len = 0; this.state = 0; this.V = Array.from({ length: 4 }, (_, k) => ({ p: 0, p2: 0, lfo: this.r() * TAU, off: (k * 0.37) % 1 })); this.lp = [new Biquad(), new Biquad()]; this.dc = [new DCBlock(sr), new DCBlock(sr)];
    this.ph = 0; this.lvl = 0; this.gain = 1; this.target = 0; this.inEnv = 0; this.cnt = 0;
  }
  capture(Lw) { this.len = Lw; for (let ch = 0; ch < 2; ch++) for (let k = 0; k < Lw; k++) this.cap[ch][k] = this.ring[ch][(this.w - Lw + k + this.n * 2) % this.n]; let e = 0; for (let k = 0; k < Lw; k++) e += this.cap[0][k] * this.cap[0][k] + this.cap[1][k] * this.cap[1][k]; this.target = Math.sqrt(e / (2 * Lw)); this.state = 1; for (const v of this.V) { v.p = (v.off * Lw) % Lw; } this.gain = 1; }
  ctl(q) {
    this.ph += TAU * q.evolve * 32 / this.sr;
    const fc = 200 * 2 ** (lerp(0, 6.2, clamp(q.bright + (Math.sin(this.ph) * 0.5 * q.depth), 0, 1)));
    this.lp[0].set('lp', fc, 0.9, 0, this.sr); this.lp[1].set('lp', fc * 1.03, 0.9, 0, this.sr);
  }
  run(iL, iR, oL, oR, o, m, q) {
    const n = this.n, Lw = Math.max(2048, Math.round(q.size * 0.001 * this.sr)), voices = q.voices | 0, iv = INTERVALS[q.intervals | 0], det = q.detune / 1200, want = q.hold ? 1 : 0;
    for (let i = o; i < o + m; i++) {
      this.ring[0][this.w] = iL[i]; this.ring[1][this.w] = iR[i]; this.w = (this.w + 1) % n; if (this.filled < n) this.filled++;
      const ab = Math.abs(iL[i]) + Math.abs(iR[i]); this.inEnv += (ab - this.inEnv) * 0.0004;
      if (want && this.state === 0 && this.filled > Lw + 64) this.capture(Lw);
      if (!want && this.state === 1) this.state = 0;
      let wl = 0, wr = 0;
      if (this.state === 1) {
        const L = this.len;
        for (let k = 0; k < voices; k++) {
          const v = this.V[k], rate = 2 ** (iv[k] / 12 + det * (k % 2 ? 1 : -1) * (k + 1) * 0.5); const a = Math.sin(Math.PI * v.p / L) ** 2; let p2 = (v.p + L / 2) % L; const b = Math.sin(Math.PI * p2 / L) ** 2;
          const pi = (x) => { const i0 = Math.floor(x) % L, i1 = (i0 + 1) % L, f = x - Math.floor(x); return [this.cap[0][i0] + (this.cap[0][i1] - this.cap[0][i0]) * f, this.cap[1][i0] + (this.cap[1][i1] - this.cap[1][i0]) * f]; };
          const A = pi(v.p), B = pi(p2); const pan = voices > 1 ? (k / (voices - 1)) * 2 - 1 : 0; const gl = 1 - Math.max(0, pan) * 0.6, gr = 1 + Math.min(0, pan) * 0.6;
          wl += (A[0] * a + B[0] * b) * gl; wr += (A[1] * a + B[1] * b) * gr; v.p += rate; if (v.p >= L) v.p -= L;
        }
        wl /= Math.sqrt(voices); wr /= Math.sqrt(voices);
      }
      wl = this.dc[0].process(this.lp[0].process(wl)); wr = this.dc[1].process(this.lp[1].process(wr));
      // CAG : ramène le niveau du drone à celui de la capture (ou au niveau cible), gain borné
      this.lvl += ((Math.abs(wl) + Math.abs(wr)) * 0.5 - this.lvl) * 0.0003;
      if (this.state === 1 && ++this.cnt >= 64) { this.cnt = 0; const tg = this.target > 1e-6 ? clamp(this.target * 0.9 / Math.max(this.lvl, 1e-6), 0.2, 4) : 1; this.gain += (tg - this.gain) * 0.01; }
      const fade = this.state === 1 ? 1 : 0; this.fd = (this.fd || 0) + (fade - (this.fd || 0)) * 0.0008;
      const g = this.gain * this.fd * q.level;
      const yl = Math.tanh(wl * g), yr = Math.tanh(wr * g);
      oL[i] = iL[i] * (1 - q.mix) + yl * q.mix; oR[i] = iR[i] * (1 - q.mix) + yr * q.mix;
    }
  }
  clear() { for (let k = 0; k < 2; k++) { this.ring[k].fill(0); this.cap[k].fill(0); this.lp[k].reset(); this.dc[k].reset(); } this.filled = 0; this.state = 0; this.fd = 0; this.gain = 1; this.lvl = 0; }
}
export const DRONE_FX = {
  infinitedrone: { id: 'infinitedrone', label: 'Infinite Drone', family: 'time',
    params: [PBOOL('hold', 'Maintenir', 1), P('size', 'Tranche capturée', 150, 2500, 900, { curve: 'exp', unit: 'ms' }), P('voices', 'Voix', 1, 4, 3, { curve: 'int' }), PCHOICE('intervals', 'Intervalles', ['Octaves + quinte', 'Sous-grave + quarte', 'Abysse', 'Accord mineur', 'Tension (triton)'], 0),
      P('detune', 'Désaccord', 0, 60, 12, { unit: 'cents' }), P('bright', 'Brillance', 0, 1, 0.55), P('evolve', 'Vitesse d’évolution', 0.02, 1, 0.12, { curve: 'exp', unit: 'Hz' }), P('depth', 'Profondeur d’évolution', 0, 1, 0.5), P('level', 'Niveau', 0.3, 2, 1), P('mix', 'Dry / Wet', 0, 1, 0.85)],
    create: (sr, seed = 1) => new Drone(DRONE_FX.infinitedrone, sr, seed),
    intensity: (t) => ({ voices: Math.round(lerp(2, 4, t)), detune: lerp(4, 40, t), depth: lerp(0.2, 1, t), mix: lerp(0.6, 1, t) }) },
};
