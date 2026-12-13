// FEEDBACK LAB — boucles de réinjection à architecture STABLE : jamais d'emballement possible.
// Garanties (testées) :
//  1. la boucle contient un saturateur à plafond réglable (c·tanh(x/c)) : l'amplitude interne ne dépasse jamais le plafond ;
//  2. un garde d'emballement mesure l'enveloppe de la boucle et réduit son gain (attaque 5 ms) dès qu'elle approche du plafond ;
//  3. un bloqueur de continu évite toute dérive ; le résultat passe en plus par le bornage ±8 de FXNode ;
//  4. kill() vide instantanément tous les états ; stop() fait chuter la boucle en ≈ 40 ms sans clic ;
//  5. freeze() fige la boucle (entrée coupée, gain ≈ 1) ; snapshot()/restore() sauvent et rappellent réglages ET état de la boucle.
// Modes : pipe (guide d'onde / tuyau), larsen (résonance de pièce), tape (bande avec flottement), metal (résonateurs inharmoniques).
// Comportements : de « résonance discrète » (gain bas) à « larsen instable » (gain haut + instabilité), toujours sous le plafond.
import { P, PCHOICE, PBOOL, clamp, lerp, TAU, dbToLin, DelayLine, DCBlock, OnePole, Biquad, gauss, rng } from './core.js';
import { FXNode } from './node.js';

const RATIOS = [1, 2.76, 5.4, 8.93, 13.34, 18.64];
const PARAMS = [
  PCHOICE('mode', 'Mode', ['Tuyau', 'Larsen', 'Bande', 'Métal'], 1),
  P('gain', 'Gain de boucle', 0, 1, 0.7),
  P('pitch', 'Hauteur', 40, 2000, 220, { curve: 'exp', unit: 'Hz' }),
  P('tone', 'Ton (aigus)', 400, 12000, 3500, { curve: 'exp', unit: 'Hz' }),
  P('character', 'Caractère', 0, 1, 0.5),
  P('excite', 'Excitation continue', 0, 1, 0.15),
  P('instab', 'Instabilité', 0, 1, 0.25),
  P('ceiling', 'Plafond de boucle', -30, 0, -9, { unit: 'dB' }),
  PBOOL('freeze', 'Figer', 0),
  P('mix', 'Dry / Wet', 0, 1, 0.75),
];

class Chan {
  constructor(sr, seed) {
    this.dl = new DelayLine(sr * 0.75); this.lp = new OnePole(sr, 3000); this.hp = new DCBlock(sr, 30); this.dc = new DCBlock(sr, 8);
    this.bp = new Biquad(); this.res = RATIOS.map(() => new Biquad()); this.fb = 0; this.env = 0; this.guard = 1; this.drift = 0; this.driftT = 0; this.wow = 0; this.r = rng(seed);
  }
  clear() { this.dl.reset(); this.lp.reset(); this.hp.reset(); this.dc.reset(); this.bp.reset(); for (const b of this.res) b.reset(); this.fb = 0; this.env = 0; this.guard = 1; this.drift = 0; this.driftT = 0; }
}

class FeedbackLab extends FXNode {
  constructor(def, sr, seed) {
    super(def, sr, seed); this.ch = [new Chan(sr, seed * 3 + 1), new Chan(sr, seed * 3 + 2)]; this.ph = 0; this.burst = 0; this.stopG = 1; this.stopT = 1; this.frz = 0; this.kEnvA = 1 - Math.exp(-1 / (0.005 * sr)); this.kEnvR = 1 - Math.exp(-1 / (0.15 * sr));
    this.kGa = 1 - Math.exp(-1 / (0.005 * sr)); this.kGr = 1 - Math.exp(-1 / (0.4 * sr)); this.kStop = 1 - Math.exp(-1 / (0.012 * sr)); this.stopped = false;
  }
  /** Impulsion d'excitation (bruit blanc ≈ 25 ms) injectée dans la boucle. */
  trigger(amount = 1) { this.burst = Math.round(0.025 * this.sr); this.burstAmt = amount; if (this.stopped) this.resume(); }
  /** Coupe immédiatement : le son tombe en ≈ 40 ms puis la boucle est vidée. */
  stop() { this.stopped = true; this.stopT = 0; }
  resume() { this.stopped = false; this.stopT = 1; }
  kill() { for (const c of this.ch) c.clear(); this.stopG = this.stopped ? 0 : 1; this.burst = 0; }
  clear() { this.kill(); }
  snapshot() { return { p: { ...this.p }, dl: this.ch.map((c) => ({ buf: Float32Array.from(c.dl.buf), w: c.dl.w, fb: c.fb, env: c.env, guard: c.guard, z: [c.lp.y, c.bp.z1, c.bp.z2, ...c.res.flatMap((b) => [b.z1, b.z2])] })) }; }
  restore(s) {
    if (!s) return; for (const [k, v] of Object.entries(s.p)) this.set(k, v); this.snap();
    s.dl.forEach((d, i) => { const c = this.ch[i]; c.dl.buf.set(d.buf); c.dl.w = d.w; c.fb = d.fb; c.env = d.env; c.guard = d.guard; c.lp.y = d.z[0]; c.bp.z1 = d.z[1]; c.bp.z2 = d.z[2]; c.res.forEach((b, k) => { b.z1 = d.z[3 + k * 2]; b.z2 = d.z[4 + k * 2]; }); });
  }
  ctl(q) {
    const sr = this.sr, mode = q.mode | 0;
    this.c = dbToLin(q.ceiling); this.g = lerp(0.5, 1.07, q.gain) ; this.frz = q.freeze ? 1 : 0;
    this.ph += TAU * 0.35 * CTLN / sr;
    for (let k = 0; k < 2; k++) {
      const c = this.ch[k];
      c.driftT += (gauss(c.r) * 0.4 - c.driftT) * 0.01; c.drift += (c.driftT - c.drift) * 0.05;
      const dr = c.drift * q.instab, f = q.pitch * 2 ** (dr * 0.35);
      c.lp.setHz((this.frz ? Math.min(q.tone, 1800) : q.tone) * (mode === 0 ? lerp(0.35, 1.6, q.character) : 1));
      if (mode === 1) c.bp.set('bp', f * (k ? 1.004 : 1), lerp(8, 60, q.character), 0, sr);
      else if (mode === 3) { const Q = lerp(25, 220, q.character), sp = lerp(0.8, 1.25, q.character); for (let r = 0; r < RATIOS.length; r++) c.res[r].set('bp', f * (1 + (RATIOS[r] - 1) * sp) * (k ? 1.003 : 1), Q, 0, sr); }
    }
  }
  run(iL, iR, oL, oR, o, m, q) {
    const sr = this.sr, mode = q.mode | 0, cc = this.c, g0 = this.g, frz = this.frz, ex = q.excite * 0.05 * cc;
    const inG = frz ? 0 : 1;
    for (let i = o; i < o + m; i++) {
      this.stopG += (this.stopT - this.stopG) * this.kStop; if (this.stopped && this.stopG < 1e-4) { this.stopG = 0; if (this.ch[0].env > 0) this.kill(); }
      for (let k = 0; k < 2; k++) {
        const c = this.ch[k], x = (k ? iR : iL)[i];
        let ns = (c.r() * 2 - 1) * ex; if (this.burst > 0) ns += (c.r() * 2 - 1) * 0.4 * cc * this.burstAmt;
        if (frz && !c.held) { c.held = true; c.hold = Math.max(c.env, 1e-6); } else if (!frz) c.held = false;
        const gEff = (frz ? 1 + clamp((c.hold - c.env) / c.hold, -1, 1) * 0.02 : g0) * c.guard;
        let s = x * inG * 0.5 + ns + c.fb * gEff, y;
        // saturateur à plafond : toute la boucle reste sous cc
        s = cc * Math.tanh(s / cc);
        if (mode === 0) {
          const L = clamp(sr / (q.pitch * 2 ** (c.drift * q.instab * 0.35)) - 1.5, 6, c.dl.n - 8);
          c.dl.write(s); y = c.dl.readHermite(L); c.fb = c.lp.process(y);
        } else if (mode === 1) {
          y = c.bp.process(s) * (1 + q.character * 2); c.fb = y * 0.9 + c.dl.readHermite(clamp(7 + c.drift * q.instab * 20, 2, 400)) * 0.1; c.dl.write(y);
        } else if (mode === 2) {
          const L = clamp((0.03 + q.character * 0.5) * sr * (1 + 0.003 * q.instab * Math.sin(this.ph * 2 + k) + 0.01 * q.instab * c.drift), 40, c.dl.n - 8);
          c.dl.write(s); y = c.dl.readHermite(L); c.fb = c.hp.process(c.lp.process(y));
        } else {
          let sum = 0; for (let r = 0; r < RATIOS.length; r++) sum += c.res[r].process(s) * (1 / Math.sqrt(1 + r * 0.7));
          y = sum * 1.6; c.fb = y;
        }
        if (mode === 1 || mode === 3) c.fb = c.lp.process(c.fb);
        c.fb = c.dc.process(c.fb);
        // garde d'emballement
        const ay = y < 0 ? -y : y; c.env += (ay - c.env) * (ay > c.env ? this.kEnvA : this.kEnvR);
        const tg = c.env > cc * 0.8 ? clamp(cc * 0.8 / c.env, 0.25, 1) : 1; c.guard += (tg - c.guard) * (tg < c.guard ? this.kGa : this.kGr);
        const wet = cc * Math.tanh(y / cc) * this.stopG;
        (k ? oR : oL)[i] = x * (1 - q.mix) + wet * q.mix * 1.4;
      }
      if (this.burst > 0) this.burst--;
    }
  }
  viz() { return { level: Math.max(this.ch[0].env, this.ch[1].env), guard: Math.min(this.ch[0].guard, this.ch[1].guard), ceiling: this.c, stopped: this.stopped }; }
}
const CTLN = 32;
export const FEEDBACK_FX = {
  feedbacklab: { id: 'feedbacklab', label: 'Feedback Lab', family: 'feedback', params: PARAMS, create: (sr, seed = 1) => new FeedbackLab(FEEDBACK_FX.feedbacklab, sr, seed),
    intensity: (t) => ({ gain: lerp(0.4, 1, t), instab: lerp(0.05, 0.9, t), excite: lerp(0.05, 0.4, t), mix: lerp(0.5, 0.9, t) }) },
};
export { FeedbackLab };
