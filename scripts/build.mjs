// Estampille la version, génère la liste de précache du service worker, puis copie app/ → dist/
// (dist/ sert à la fois de frontendDist pour Tauri et de dossier à publier en HTTPS pour la PWA Android).
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync, rmSync, cpSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, 'app');
const DIST = join(ROOT, 'dist');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

const SKIP = new Set(['sw.js', 'js/build-info.js']);
const walk = (dir) => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = walk(APP).map((p) => relative(APP, p).split(sep).join('/')).filter((f) => !f.endsWith('.txt')).sort();

// Empreinte du contenu (hors sw.js et build-info.js, qui en dépendent)
const hash = createHash('sha256');
for (const f of files.filter((f) => !SKIP.has(f))) { hash.update(f); hash.update(readFileSync(join(APP, f))); }
const short = hash.digest('hex').slice(0, 10);
const version = `${pkg.version}+${short}`;

writeFileSync(join(APP, 'js', 'build-info.js'), `// Régénéré par scripts/build.mjs (version + empreinte du contenu).\nexport const BUILD = ${JSON.stringify({ version, date: new Date().toISOString() })};\n`);

const precache = ['./', ...files.filter((f) => f !== 'sw.js').map((f) => `./${f}`)];
const sw = readFileSync(join(APP, 'sw.js'), 'utf8');
const block = `/*BUILD:START*/\nconst VERSION = ${JSON.stringify(short)};\nconst PRECACHE = ${JSON.stringify(precache, null, 2)};\n/*BUILD:END*/`;
if (!/\/\*BUILD:START\*\/[\s\S]*\/\*BUILD:END\*\//.test(sw)) throw new Error('Marqueurs BUILD introuvables dans app/sw.js');
writeFileSync(join(APP, 'sw.js'), sw.replace(/\/\*BUILD:START\*\/[\s\S]*\/\*BUILD:END\*\//, () => block));

rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST, { recursive: true });
cpSync(APP, DIST, { recursive: true });
console.log(`version ${version}`);
console.log(`${precache.length} fichiers précachés · dist/ prêt (${files.length} fichiers)`);
