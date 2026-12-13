// FUZZ ARCHITECT — chaîne de distorsion composable : 4 étages ordonnables (chaque étage choisit sa non-linéarité ou reste éteint),
// filtres avant (passe-haut / passe-bas) et après, gain d'entrée, drive global réparti sur les étages actifs, symétrie, ton, sortie, dry/wet.
// L'ordre des étages change le résultat (fuzz → repli ≠ repli → fuzz) : c'est vérifié par test.
import { P, PCHOICE, lerp, clamp, Biquad, DCBlock } from './core.js';
import { FXNode, dbg } from './node.js';
import { DIST_FX } from './fx-dist.js';

export const STAGE_KINDS = ['off', 'hardclip', 'softclip', 'waveshaper', 'saturation', 'fuzz', 'overdrive', 'heavy', 'asym', 'foldback'];
const KIND_LABELS = ['— éteint —', ...STAGE_KINDS.slice(1).map((k) => DIST_FX[k].label)];
const BLK = 32;

class FuzzArch extends FXNode {
  constructor(def, sr, seed) {
    super(def, sr, seed); this.pool = [0, 1, 2, 3].map(() => ({})); this.sL = new Float32Array(BLK); this.sR = new Float32Array(BLK);
    this.pre = [new Biquad(), new Biquad(), new Biquad(), new Biquad()]; this.post = [new Biquad(), new Biquad()]; this.postHp = [new Biquad(), new Biquad()]; this.dc = [new DCBlock(sr), new DCBlock(sr)];
    this.active = [];
  }
  child(slot, kind) { const pl = this.pool[slot]; if (!pl[kind]) pl[kind] = DIST_FX[kind].create(this.sr, 100 + slot * 11); return pl[kind]; }
  ctl(q) {
    this.active = []; for (let s = 0; s < 4; s++) { const k = STAGE_KINDS[q['stage' + (s + 1)] | 0]; if (k !== 'off') this.active.push([s, k]); }
    const n = Math.max(1, this.active.length), per = q.drive / n + (n > 1 ? 2 : 0), sr = this.sr;
    for (const [s, k] of this.active) { const c = this.child(s, k); c.set('drive', clamp(per, 0, 48)); c.set('symmetry', q.symmetry); c.set('level', 0); c.set('mix', 1); c.set('tone', 18000); }
    this.gIn = dbg(q.input); this.gOut = dbg(q.output);
    this.pre[0].set('hp', q.prehp, 0.707, 0, sr); this.pre[1].set('hp', q.prehp, 0.707, 0, sr); this.pre[2].set('lp', q.prelp, 0.707, 0, sr); this.pre[3].set('lp', q.prelp, 0.707, 0, sr);
    for (let c = 0; c < 2; c++) { this.post[c].set('lp', q.tone, 0.707, 0, sr); this.postHp[c].set('hp', q.posthp, 0.707, 0, sr); }
  }
  run(iL, iR, oL, oR, o, m, q) {
    const a = this.sL, b = this.sR, gi = this.gIn, go = this.gOut;
    for (let i = 0; i < m; i++) { a[i] = this.pre[2].process(this.pre[0].process(iL[o + i])) * gi; b[i] = this.pre[3].process(this.pre[1].process(iR[o + i])) * gi; }
    for (const [s, k] of this.active) this.child(s, k).process(a, b, a, b, m);
    for (let i = 0; i < m; i++) {
      let yl = this.dc[0].process(this.postHp[0].process(this.post[0].process(a[i]))) * go, yr = this.dc[1].process(this.postHp[1].process(this.post[1].process(b[i]))) * go;
      oL[o + i] = iL[o + i] + (yl - iL[o + i]) * q.mix; oR[o + i] = iR[o + i] + (yr - iR[o + i]) * q.mix;
    }
  }
  clear() { for (const pl of this.pool) for (const c of Object.values(pl)) c.reset(); for (const f of [...this.pre, ...this.post, ...this.postHp]) f.reset(); for (const d of this.dc) d.reset(); }
  viz() { return { stages: this.active.map(([, k]) => k) }; }
}
const st = (i, def) => PCHOICE('stage' + i, 'Étage ' + i, KIND_LABELS, def);
export const FUZZ_ARCH = {
  fuzzarch: { id: 'fuzzarch', label: 'Fuzz Architect', family: 'fuzz',
    params: [st(1, 5), st(2, 9), st(3, 0), st(4, 0), P('input', 'Gain d’entrée', -24, 24, 0, { unit: 'dB' }), P('drive', 'Drive global', 0, 60, 24, { unit: 'dB' }), P('symmetry', 'Symétrie', -1, 1, 0.2),
      P('prehp', 'Filtre avant : passe-haut', 20, 2000, 80, { curve: 'exp', unit: 'Hz' }), P('prelp', 'Filtre avant : passe-bas', 800, 18000, 12000, { curve: 'exp', unit: 'Hz' }), P('posthp', 'Filtre après : passe-haut', 20, 1000, 30, { curve: 'exp', unit: 'Hz' }),
      P('tone', 'Ton (filtre après : passe-bas)', 500, 18000, 7000, { curve: 'exp', unit: 'Hz' }), P('output', 'Sortie', -30, 6, -9, { unit: 'dB' }), P('mix', 'Dry / Wet', 0, 1, 1)],
    create: (sr, seed = 1) => new FuzzArch(FUZZ_ARCH.fuzzarch, sr, seed), intensity: (t) => ({ drive: lerp(10, 54, t), mix: lerp(0.5, 1, t), stage3: t > 0.6 ? 7 : 0 }) },
};
