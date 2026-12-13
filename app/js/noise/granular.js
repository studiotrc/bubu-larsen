// GRANULAR DESTROYER — le signal entrant est écrit en continu dans un tampon circulaire ; des grains fenêtrés (Hann) y sont relus
// avec position, hauteur, sens et durée dispersés, puis détruits (saturation + réduction de résolution + découpe aléatoire).
// Freeze : l'écriture s'arrête, le tampon devient la matière première (les grains continuent de la sculpter).
// Sécurité : 32 grains maximum, normalisation par la densité, saturation douce, bloqueur de continu.
import { P, PBOOL, PCHOICE, clamp, lerp, TAU, DCBlock } from './core.js';
import { FXNode } from './node.js';

const MAXG = 32;
class Granular extends FXNode {
  constructor(def, sr, seed) {
    super(def, sr, seed); this.n = Math.round(sr * 3); this.buf = [new Float32Array(this.n), new Float32Array(this.n)]; this.w = 0;
    this.G = Array.from({ length: MAXG }, () => ({ on: false, pos: 0, rate: 1, age: 0, len: 1, pan: 0, gate: 1 })); this.acc = 0; this.dc = [new DCBlock(sr), new DCBlock(sr)]; this.hold = 0; this.gl = 0; this.gr = 0;
  }
  spawn(q) {
    const g = this.G.find((x) => !x.on); if (!g) return; const r = this.r, sr = this.sr;
    const win = clamp(q.span * 0.001 * sr, 256, this.n - 8);
    const base = q.position * win; const scat = (r() * 2 - 1) * q.scatter * win * 0.5;
    const back = clamp(base + scat + 64, 64, this.n - 8);
    const pr = q.pitch + (r() * 2 - 1) * q.spray; const rev = r() < q.reverse;
    g.rate = 2 ** (pr / 12) * (rev ? -1 : 1); g.len = Math.max(96, Math.round(q.size * 0.001 * sr * (0.5 + r())));
    const w = this.hold ? this.hw : this.w;
    g.pos = w - back + (rev ? g.len : 0); g.age = 0; g.on = true; g.pan = (r() * 2 - 1) * q.stereo; g.gate = r() < q.stutter ? 0 : 1;
  }
  run(iL, iR, oL, oR, o, m, q) {
    const n = this.n, per = this.sr / q.density, dr = q.destroy, drive = 1 + dr * 14, qb = Math.round(lerp(14, 3, dr)), steps = 2 ** qb, hold = q.freeze ? 1 : 0;
    if (hold && !this.hold) { this.hold = 1; this.hw = this.w; } else if (!hold) this.hold = 0;
    const norm = 1 / Math.sqrt(Math.max(1, q.density * q.size * 0.001));
    for (let i = o; i < o + m; i++) {
      if (!this.hold) { this.buf[0][this.w] = iL[i]; this.buf[1][this.w] = iR[i]; this.w = (this.w + 1) % n; }
      this.acc += 1; if (this.acc >= per) { this.acc -= per * (0.5 + this.r()); this.spawn(q); }
      let aL = 0, aR = 0;
      for (const g of this.G) {
        if (!g.on) continue;
        const w = 0.5 - 0.5 * Math.cos(TAU * g.age / g.len); let p = g.pos; p = ((p % n) + n) % n; const i0 = Math.floor(p), f = p - i0, i1 = (i0 + 1) % n;
        if (g.gate) { const vl = this.buf[0][i0] + (this.buf[0][i1] - this.buf[0][i0]) * f, vr = this.buf[1][i0] + (this.buf[1][i1] - this.buf[1][i0]) * f; aL += vl * w * (1 - Math.max(0, g.pan)); aR += vr * w * (1 + Math.min(0, g.pan)); }
        g.pos += g.rate; g.age++; if (g.age >= g.len) g.on = false;
      }
      aL *= norm * 1.8; aR *= norm * 1.8;
      if (dr > 0.001) { aL = Math.tanh(aL * drive) / Math.tanh(drive * 0.5 + 0.5); aR = Math.tanh(aR * drive) / Math.tanh(drive * 0.5 + 0.5); aL = Math.round(aL * steps) / steps; aR = Math.round(aR * steps) / steps; }
      aL = this.dc[0].process(aL); aR = this.dc[1].process(aR);
      oL[i] = iL[i] * (1 - q.mix) + aL * q.mix; oR[i] = iR[i] * (1 - q.mix) + aR * q.mix;
    }
  }
  clear() { this.buf[0].fill(0); this.buf[1].fill(0); for (const g of this.G) g.on = false; for (const d of this.dc) d.reset(); this.hold = 0; this.acc = 0; }
}
export const GRAIN_FX = {
  granulardestroyer: { id: 'granulardestroyer', label: 'Granular Destroyer', family: 'grain',
    params: [P('size', 'Taille des grains', 10, 500, 90, { curve: 'exp', unit: 'ms' }), P('density', 'Densité', 1, 80, 18, { curve: 'exp', unit: '/s' }), P('span', 'Fenêtre de lecture', 100, 2800, 900, { curve: 'exp', unit: 'ms' }), P('position', 'Position', 0, 1, 0.5), P('scatter', 'Dispersion de position', 0, 1, 0.5),
      P('pitch', 'Hauteur', -24, 24, 0, { unit: 'demi-tons' }), P('spray', 'Dispersion de hauteur', 0, 12, 2, { unit: 'demi-tons' }), P('reverse', 'Grains inversés', 0, 1, 0.2), P('stutter', 'Trous (bégaiement)', 0, 0.9, 0.1), P('stereo', 'Dispersion stéréo', 0, 1, 0.6),
      P('destroy', 'Destruction', 0, 1, 0.3), PBOOL('freeze', 'Figer le tampon', 0), P('mix', 'Dry / Wet', 0, 1, 0.8)],
    create: (sr, seed = 1) => new Granular(GRAIN_FX.granulardestroyer, sr, seed),
    intensity: (t) => ({ destroy: lerp(0.1, 1, t), density: lerp(8, 50, t), spray: lerp(0, 10, t), reverse: lerp(0, 0.5, t), stutter: lerp(0, 0.5, t), mix: lerp(0.5, 1, t) }) },
};
