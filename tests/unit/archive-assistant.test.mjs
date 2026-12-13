import test from 'node:test';
import assert from 'node:assert/strict';
import { recommend, classify, knobKind, toConfigChain, describeProposal, UNIVERSES } from '../../app/js/archive/assistant.js';
import { newControls } from '../../app/js/lib/models.js';

let n = 0;
const ctl = (names) => names.map((name, i) => ({ id: `c${i + 1}`, name, min: 0, max: 10 }));
const g = (name, brand, category, names, extra = {}) => ({ id: `g${++n}`, name, brand, category, status: 'EN SERVICE', controls: names ? ctl(names) : newControls(category), ...extra });
const RIG = () => [
  g('Big Muff', 'Electro-Harmonix', 'pedal', ['Volume', 'Tone', 'Sustain']),
  g('RAT', 'ProCo', 'pedal', ['Distortion', 'Filter', 'Volume']),
  g('NS-2', 'Boss', 'pedal', ['Threshold', 'Decay']),
  g('Memory Man', 'EHX', 'pedal', ['Delay', 'Feedback', 'Blend']),
  g('Holy Grail', 'EHX', 'pedal', ['Reverb', 'Mix']),
  g('Orange Rockerverb', 'Orange', 'amp', null),
  g('4x12', 'Marshall', 'cab', []),
  g('SM57', 'Shure', 'mic', null),
];
const IDS = (gear) => new Set(gear.map((x) => x.id));

test('classification : nom, puis réglages, sinon inconnu', () => {
  assert.equal(classify(g('Big Muff', 'EHX', 'pedal', ['Volume'])).role, 'fuzz');
  assert.equal(classify(g('NS-2', 'Boss', 'pedal', ['Threshold', 'Decay'])).role, 'gate');
  assert.equal(classify(g('Machin', '', 'pedal', ['Threshold', 'Ratio'])).role, 'comp');
  assert.equal(classify(g('Chose', '', 'pedal', ['Volume'])).role, null);
  assert.equal(classify(g('X', '', 'amp', [])).role, 'amp');
  assert.equal(knobKind('Sustain', 'fuzz'), 'gain'); assert.equal(knobKind('Time', 'reverb'), 'decay');
});

test('assistant : chaîne composée UNIQUEMENT du matériel de l’inventaire, dans l’ordre du signal, réglages dans les bornes', () => {
  const gear = RIG(), ids = IDS(gear);
  for (const u of Object.keys(UNIVERSES)) {
    const r = recommend({ gear, universe: u, tuning: 'dropC' });
    assert.equal(r.empty, false, u); assert.ok(r.steps.length >= 3, u);
    for (const s of r.steps) {
      assert.ok(ids.has(s.gearId), `${u} : matériel inconnu ${s.gearId}`);
      const gg = gear.find((x) => x.id === s.gearId);
      for (const x of s.set) { const c = gg.controls.find((k) => k.id === x.controlId); assert.ok(c, 'potard réel'); assert.ok(x.value >= c.min && x.value <= c.max); assert.ok(x.why); }
      for (const v of Object.values(s.values)) assert.ok(v >= 0 && v <= 10);
    }
    const order = ['tuner', 'wah', 'comp', 'fuzz', 'boost', 'overdrive', 'dist', 'gate', 'eq', 'pitch', 'filter', 'mod', 'delay', 'reverb', 'looper', 'amp', 'cab', 'mic'];
    const idx = r.steps.map((s) => order.indexOf(s.role)); assert.deepEqual(idx, [...idx].sort((a, b) => a - b), `${u} : ordre du signal`);
  }
});

test('assistant : univers différents → recommandations différentes ; crust coupe delay et reverb présents', () => {
  const gear = RIG();
  const crust = recommend({ gear, universe: 'crust' }), post = recommend({ gear, universe: 'postmetal' });
  const delayC = crust.steps.find((s) => s.role === 'delay'), delayP = post.steps.find((s) => s.role === 'delay');
  assert.equal(delayC.on, false); assert.equal(delayP.on, true);
  assert.notDeepEqual(crust.steps.map((s) => s.values), post.steps.map((s) => s.values));
  const gate = (r) => r.steps.find((s) => s.role === 'gate').set.find((x) => x.name === 'Threshold').value;
  assert.ok(gate(crust) > gate(post), 'le crust serre le gate plus que le post-metal');
});

test('assistant : jamais de matériel inventé — manques signalés, inventaire vide, matériel hors service ignoré', () => {
  const empty = recommend({ gear: [], universe: 'doom' }); assert.equal(empty.empty, true); assert.match(empty.reason, /inventaire/);
  const onlyAmp = recommend({ gear: [g('Amp', 'X', 'amp', null)], universe: 'doom' }); assert.equal(onlyAmp.steps.length, 1);
  assert.ok(onlyAmp.missing.some((m) => m.role === 'fuzz'), 'fuzz absent signalé'); assert.ok(onlyAmp.missing.every((m) => m.text));
  const gear = RIG(); gear[0].status = 'VENDU'; gear[1].deletedAt = 123;
  const r = recommend({ gear, universe: 'doom' }); assert.ok(!r.steps.some((s) => s.gearId === gear[0].id || s.gearId === gear[1].id)); assert.ok(r.excluded.includes(gear[0].id));
  const noGuitarOnly = recommend({ gear: [g('Guitare', '', 'guitar', null)], universe: 'doom' }); assert.equal(noGuitarOnly.empty, true);
});

test('assistant : objectif et accordage modifient réellement les réglages ; boucle d’effets ; export config', () => {
  const gear = RIG();
  const base = recommend({ gear, universe: 'doom', goal: 'none', tuning: 'standard' }), heavy = recommend({ gear, universe: 'doom', goal: 'heavy', tuning: 'standard' }), low = recommend({ gear, universe: 'doom', tuning: 'dropA' });
  const amp = (r) => r.steps.find((s) => s.role === 'amp').set.find((x) => x.name === 'Basses').value;
  assert.ok(amp(low) < amp(base), 'accordage grave : graves réduits');
  const gainSet = (r) => r.steps.find((s) => s.role === 'fuzz').set.find((x) => x.name === 'Sustain').value; assert.ok(gainSet(heavy) >= gainSet(base));
  const loop = recommend({ gear, universe: 'postmetal', useLoop: true }); const roles = loop.steps.map((s) => s.role); assert.ok(roles.indexOf('delay') > roles.indexOf('amp'));
  const chain = toConfigChain(base.steps); assert.equal(chain.length, base.steps.length); assert.ok(chain.every((l) => l.gearId && typeof l.on === 'boolean' && l.values));
  assert.match(describeProposal(base, { universe: 'doom', goal: 'none', tuning: 'standard', gearName: (id) => gear.find((x) => x.id === id).name }), /DOOM/);
});
