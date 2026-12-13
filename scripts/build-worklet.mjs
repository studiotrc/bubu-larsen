// Assemble le moteur du Noise Generator en UN fichier autonome pour l'AudioWorklet (app/js/noise/noise-worklet.js).
// Le CSP impose script-src 'self' et certains moteurs de worklet ne résolvent pas les imports : on regroupe donc les modules
// en closures. Les sources restent les modules ES de app/js/noise/ (testés sous Node) ; ce fichier est GÉNÉRÉ — ne pas l'éditer.
// Un test unitaire vérifie qu'il est à jour (tests/unit/noise-worklet.test.mjs).
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'app', 'js', 'noise');
export const ORDER = ['core.js', 'node.js', 'fx-dist.js', 'fx-freq.js', 'fx-time.js', 'feedback.js', 'granular.js', 'drone.js', 'stft.js', 'spectral.js', 'fuzzarch.js', 'sources.js', 'registry.js', 'mod.js', 'limiter.js', 'engine.js'];

export function bundle() {
  let out = `// GÉNÉRÉ par scripts/build-worklet.mjs — ne pas modifier. Moteur du Noise Generator (BUBU LARSEN) pour AudioWorklet.\n'use strict';\nconst __m = {};\n`;
  for (const f of ORDER) {
    let src = readFileSync(join(DIR, f), 'utf8'); const exportsList = [];
    // imports : « import { a, b as c } from './x.js'; » → destructuration
    src = src.replace(/^import\s*\{([\s\S]*?)\}\s*from\s*'\.\/([\w.-]+)';?\s*$/gm, (_, names, mod) => {
      const list = names.split(',').map((s) => s.trim()).filter(Boolean).map((s) => { const m = s.match(/^(\w+)\s+as\s+(\w+)$/); return m ? `${m[1]}: ${m[2]}` : s; });
      return `const { ${list.join(', ')} } = __m['${mod}'];`;
    });
    if (/^import\s/m.test(src)) throw new Error(`${f} : import non géré`);
    src = src.replace(/^export\s+(const|let|class|function)\s+(\w+)/gm, (_, kind, name) => { exportsList.push(name); return `${kind} ${name}`; });
    src = src.replace(/^export\s*\{([\s\S]*?)\};?\s*$/gm, (_, names) => { for (const n of names.split(',').map((s) => s.trim()).filter(Boolean)) exportsList.push(n); return ''; });
    if (/^export\s/m.test(src)) throw new Error(`${f} : export non géré`);
    out += `\n// ---- ${f} ----\n__m['${f}'] = (() => {\n${src}\nreturn { ${[...new Set(exportsList)].join(', ')} };\n})();\n`;
  }
  out += `
// ---- processeur ----
const { Engine } = __m['engine.js'];
const ALLOWED = new Set(['addSource', 'removeSource', 'addFx', 'removeFx', 'moveFx', 'setParam', 'setFx', 'setSource', 'setSample', 'setMacro', 'addMacroTarget', 'setMaster', 'setBpm', 'setBypass', 'panic', 'resume', 'resetAll']);
class BubuNoise extends AudioWorkletProcessor {
  constructor() {
    super(); this.engine = new Engine(sampleRate, 1); this.t = 0; this.every = Math.max(1, Math.round(sampleRate / 128 / 25));
    this.port.onmessage = (e) => this.onMsg(e.data);
  }
  onMsg(m) {
    try {
      if (m.t === 'load') { const wasPanicked = this.engine.panicked; this.engine = Engine.fromJSON(m.state, sampleRate); if (wasPanicked) this.engine.panic('conservé'); }
      else if (m.t === 'call' && ALLOWED.has(m.method)) this.engine[m.method](...m.args);
      else if (m.t === 'mod') { const e = this.engine; if (m.op === 'add') e.mod.addSource(m.id, m.type, m.params); else if (m.op === 'remove') e.mod.removeSource(m.id); else if (m.op === 'route') e.mod.route(m.src, m.slot, m.param, m.amount); else if (m.op === 'unroute') e.mod.unroute(m.src, m.slot, m.param); else if (m.op === 'set') e.mod.sources.get(m.id)?.set(m.param, m.value); }
      else if (m.t === 'node') { const e = this.engine; const s = e.slot(m.id); const n = s && s.node; if (n && typeof n[m.method] === 'function' && ['trigger', 'stop', 'resume', 'kill', 'snapshot', 'restore', 'setMask', 'reset'].includes(m.method)) { const r = n[m.method](...(m.args || [])); if (m.reply) this.port.postMessage({ t: 'reply', token: m.reply, value: r === undefined ? null : r }); } }
      else if (m.t === 'state') this.port.postMessage({ t: 'state', state: this.engine.toJSON(), token: m.token });
    } catch (err) { this.port.postMessage({ t: 'error', message: String(err && err.message || err) }); }
  }
  process(inputs, outputs) {
    const out = outputs[0]; if (!out || !out[0]) return true;
    const L = out[0], R = out[1] || out[0], inp = inputs[0] || [];
    this.engine.process(L, R, L.length, inp[0] || null, inp[1] || inp[0] || null);
    if (++this.t % this.every === 0) { this.port.postMessage({ t: 'viz', viz: this.engine.viz(), events: this.engine.takeEvents() }); }
    return true;
  }
}
registerProcessor('bubu-noise', BubuNoise);
`;
  return out;
}
if (process.argv[1] && process.argv[1].endsWith('build-worklet.mjs')) {
  const code = bundle(); writeFileSync(join(DIR, 'noise-worklet.js'), code); console.log(`noise-worklet.js : ${(code.length / 1024).toFixed(0)} Ko`);
}
