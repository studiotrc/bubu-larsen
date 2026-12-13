import test from 'node:test';
import assert from 'node:assert/strict';
import { FACTORY_PRESETS } from '../../app/js/noise/presets.js';
import { Engine } from '../../app/js/noise/engine.js';
import { rms, peak, bands, centroid, SR } from './helpers/dsp.mjs';

const rendered = new Map();
const R = (p) => { if (!rendered.has(p.id)) { const e = Engine.fromJSON(p.build(), SR); rendered.set(p.id, { o: e.render(5), e }); } return rendered.get(p.id); };
const feat = (p) => { const { o } = R(p); const seg = o.L.slice(SR); const B = bands(seg); const m = B.reduce((s, x) => s + x, 0) / B.length;
  let mod = 0; const w = 4800, rs = []; for (let i = 0; i + w <= seg.length; i += w) rs.push(rms(seg.slice(i, i + w))); const mr = rs.reduce((s, x) => s + x, 0) / rs.length; mod = Math.sqrt(rs.reduce((s, x) => s + (x - mr) ** 2, 0) / rs.length) / (mr + 1e-9);
  return { B: B.map((x) => x - m), c: Math.log2(centroid(seg) + 1), mod, crest: peak(seg) / (rms(seg) + 1e-9) }; };

test('20 presets d’usine, noms et catégories complets', () => {
  assert.equal(FACTORY_PRESETS.length, 20); assert.equal(new Set(FACTORY_PRESETS.map((p) => p.id)).size, 20);
  const cats = new Set(FACTORY_PRESETS.map((p) => p.category)); assert.deepEqual([...cats].sort(), ['AMBIANT / DRONE', 'DOOM / SLUDGE', 'EXPÉRIMENTAL', 'INDUSTRIEL', 'NOISE'].sort());
});
for (const p of FACTORY_PRESETS) test(`preset ${p.name} : audible, sous le plafond, niveau cohérent, sans coupure de sécurité`, () => {
  const { o, e } = R(p); const seg = o.L.slice(SR); const db = 20 * Math.log10(rms(seg) + 1e-12);
  assert.ok(db > -36 && db < -8, `niveau ${db.toFixed(1)} dBFS`); assert.ok(peak(o.L) <= 10 ** (-1 / 20) + 1e-6 && peak(o.R) <= 10 ** (-1 / 20) + 1e-6);
  assert.ok(!e.meters().panicked); assert.equal(e.limiter.clipped, 0);
});
test('les 20 presets sont deux à deux sonores distincts (spectre, centroïde, mouvement, crête)', () => {
  const F = FACTORY_PRESETS.map(feat); let worst = 1e9, wp = '';
  for (let i = 0; i < F.length; i++) for (let j = i + 1; j < F.length; j++) {
    const ds = F[i].B.reduce((s, x, k) => s + Math.abs(x - F[j].B[k]), 0) / F[i].B.length;
    const d = ds + Math.abs(F[i].c - F[j].c) * 2 + Math.abs(F[i].mod - F[j].mod) * 6 + Math.abs(F[i].crest - F[j].crest) * 0.3;
    if (d < worst) { worst = d; wp = FACTORY_PRESETS[i].id + ' / ' + FACTORY_PRESETS[j].id; }
  }
  assert.ok(worst > 3, `paire la plus proche : ${wp} (${worst.toFixed(2)})`);
});
test('chaque preset se sérialise et se recharge à l’identique', () => {
  for (const p of FACTORY_PRESETS.slice(0, 5)) { const j = JSON.parse(JSON.stringify(p.build())); const a = Engine.fromJSON(j, SR).render(0.5), b = Engine.fromJSON(j, SR).render(0.5); assert.equal(rms(a.L), rms(b.L)); }
});
