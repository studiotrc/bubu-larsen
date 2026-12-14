// Tests de bout en bout dans un vrai Chrome (Playwright). Aucun mock du stockage : IndexedDB, Service Worker et
// MediaRecorder réels. Le micro est un périphérique audio simulé par Chrome (--use-fake-device-for-media-stream).
//   npm run test:e2e        (le build doit avoir été lancé : npm run build)
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const mod = await import('playwright').catch(() => createRequire('/opt/npm-tools/')('playwright'));
const chromium = mod.chromium ?? mod.default?.chromium;
const { start } = await import(join(ROOT, 'scripts', 'serve.mjs'));
const { unzip } = await import(join(ROOT, 'app', 'js', 'lib', 'zip.js'));

// US_TMP : dossier des fichiers de test (WAV, ZIP). Chrome garde son TMPDIR par défaut (chemins de socket courts requis).
const TMP = mkdtempSync(join(process.env.US_TMP || tmpdir(), 'us-e2e-'));
const ART = join(ROOT, 'tests', 'e2e', 'artifacts');
mkdirSync(ART, { recursive: true });

const server = await start(0, join(ROOT, 'app'));
const PORT = server.address().port;
const BASE = `http://localhost:${PORT}/`;
const CHROME = process.env.CHROME_PATH || (existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined);
const ARGS = ['--no-sandbox', '--disable-background-networking', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'];
const browser = await chromium.launch({ executablePath: CHROME, args: ARGS });

// ---------- utilitaires ----------
function wav(fn, seconds = 3, sr = 44100) {
  const n = Math.floor(sr * seconds);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, fn(i / sr))) * 32767), 44 + i * 2);
  return buf;
}
const WAV_A = join(TMP, 'grave.wav'); writeFileSync(WAV_A, wav((t) => 0.2 * Math.sin(2 * Math.PI * 220 * t)));
const WAV_B = join(TMP, 'brillant.wav'); writeFileSync(WAV_B, wav((t) => 0.5 * Math.sin(2 * Math.PI * 1800 * t) + 0.3 * Math.sin(2 * Math.PI * 3600 * t)));
// riff synthétique : power chord La5 frappé à chaque temps, 100 BPM, 16 s (vérité terrain connue pour l'analyse approfondie)
const WAV_RIFF = join(TMP, 'riff-la5.wav');
writeFileSync(WAV_RIFF, wav((t) => { const tb = t % 0.6; const env = Math.exp(-tb / 0.35); let v = 0; for (const f of [110, 164.81]) for (let k = 1; k <= 5; k++) v += Math.sin(2 * Math.PI * f * k * t) / k; return 0.12 * env * v; }, 16));
// PNG 2×2 valide (une photo de test minuscule)
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGP8z8Dwn4GBgYGJAQoAHhgCAh6X4CYAAAAASUVORK5CYII=';
const PHOTO = join(TMP, 'feuille.png'); writeFileSync(PHOTO, Buffer.from(PNG_B64, 'base64'));
const sha = (b) => createHash('sha256').update(b).digest('hex');

const results = [];
async function test(name, fn) {
  if (process.env.ONLY && !new RegExp(process.env.ONLY, 'i').test(name)) return;
  process.stdout.write(`  … ${name}`);
  const t0 = Date.now();
  try { await fn(); results.push({ name, ok: true }); console.log(`\r  ok   ${name}  (${((Date.now() - t0) / 1000).toFixed(1)} s)`); }
  catch (e) { results.push({ name, ok: false, err: e }); const at = String(e.stack || '').split('\n').find((l) => l.includes('run.mjs') && !l.includes('withPage')); console.log(`\r  FAIL ${name}\n       ${String(e.message).split('\n').slice(0, 4).join('\n       ')}\n       @ ${(at || '').trim().replace(/^.*run\.mjs/, 'run.mjs')}`); }
}

/** Contexte neuf (stockage vierge) + collecte d'erreurs console et de requêtes externes. */
async function withPage(opts, fn) {
  const { viewport = { width: 1440, height: 900 }, mobile = false, noPicker = false, allowErrors = [] } = typeof opts === 'function' ? {} : opts;
  fn = typeof opts === 'function' ? opts : fn;
  const ctx = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, permissions: ['microphone'], acceptDownloads: true });
  if (noPicker) await ctx.addInitScript(() => { delete window.showSaveFilePicker; });
  const errors = [], external = [];
  const watch = (p) => {
    p.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    p.on('console', (m) => { if (m.type() === 'error' && !allowErrors.some((a) => m.text().includes(a))) errors.push(`console.error: ${m.text()}`); });
  };
  ctx.on('page', watch);
  ctx.on('request', (r) => { const u = new URL(r.url()); if (/^https?:$/.test(u.protocol) && u.origin !== new URL(BASE).origin) external.push(r.url()); });
  const page = await ctx.newPage();
  try {
    await page.goto(BASE);
    await page.waitForSelector('#view h1, #view .empty');
    await fn(page, ctx);
    assert.deepEqual(errors, [], `erreurs console / page :\n${errors.join('\n')}`);
    assert.deepEqual(external, [], `requêtes réseau externes :\n${external.join('\n')}`);
  } catch (e) {
    try { await page.screenshot({ path: join(ART, `${name_(e)}.png`) }); } catch { /* page fermée */ }
    throw e;
  } finally { await ctx.close(); }
}
const name_ = () => `fail-${results.length + 1}`;

const db = (page, expr) => page.evaluate(`(async () => { const db = await import('./js/lib/db.js'); return (${expr}); })()`);
const go = async (page, hash) => { await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForTimeout(250); await page.waitForSelector('#view h1, #view .empty, #view .formhead'); };
const saved = (page) => page.waitForFunction(() => /ENREGISTRÉ \d{2}:\d{2}/.test(document.querySelector('span.kicker[role=status]')?.textContent || ''), null, { timeout: 5000 });
const btn = (page, name) => page.getByRole('button', { name, exact: true });
/** Attend que le nombre de lignes de registre atteigne n (les listes se redessinent de façon asynchrone). */
const rowsEq = (page, n, sel = '.ledger__row') => page.waitForFunction(([q, k]) => document.querySelectorAll(q).length === k, [sel, n], { timeout: 5000 }).catch(async () => { assert.equal(await page.locator(sel).count(), n, `${sel} : ${n} attendu(s)`); });
/** Attend (sondage côté Node) qu'une expression évaluée avec `db` devienne vraie ; renvoie sa valeur. */
const openActions = (page) => page.evaluate(() => document.querySelector('details#actions')?.setAttribute('open', ''));
async function until(page, expr, timeout = 10000) {
  const t0 = Date.now();
  for (;;) {
    let v; try { v = await db(page, expr); } catch { v = null; }
    if (v) return v;
    if (Date.now() - t0 > timeout) throw new Error(`délai dépassé en attendant : ${expr}`);
    await page.waitForTimeout(150);
  }
}
const ids = async (page, store) => db(page, `(await db.getAll('${store}')).map(r => r.id)`);

async function importTake(page, file) {
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), btn(page, 'IMPORTER UN FICHIER').click()]);
  await fc.setFiles(file);
  await page.waitForSelector('.take canvas');
}
async function newRiffViaUi(page, title) {
  await go(page, '#/vault');
  await btn(page, 'NOUVEAU RIFF').first().click();
  await page.waitForSelector('input.titleinput');
  await openRiffDrawers(page);
  if (title) { await page.fill('input.titleinput', title); await saved(page); }
}
// fiche riff : CLASSER et ACCORDS ET TONALITÉ sont repliés par défaut (facultatifs)
const openRiffDrawers = (page) => page.evaluate(() => document.querySelectorAll('#riff-sort, #riff-theory').forEach((d) => d.setAttribute('open', '')));

console.log(`\nBUBU LARSEN — tests E2E (Chrome ${browser.version()}, ${BASE})\n`);

// =====================================================================================
await test('démarrage : accueil, 6 routes, aucune erreur, aucun réseau externe', () => withPage(async (page) => {
  assert.match(await page.title(), /BUBU LARSEN/);
  for (const [hash, h1] of [['#/vault', /RIFF VAULT/i], ['#/lab', /RIFF LAB/i], ['#/archive', /TONE ARCHIVE/i], ['#/space/monastr', /MONASTR/i], ['#/space/plastmassa', /PLASTMASSA/i], ['#/data', /SAUVEGARDES/i]]) {
    await go(page, hash);
    assert.match(await page.locator('#view h1').first().innerText(), h1, hash);
  }
  await go(page, '#/inexistant');
  assert.match(await page.locator('#view').innerText(), /PAGE INTROUVABLE/);
}));

await test('accueil : les trois créateurs (riffs, son, pédales) en premier, REC IDÉE, reprise du dernier travail', () => withPage(async (page) => {
  const hrefs = await page.locator('a.mod').evaluateAll((els) => els.map((e) => e.getAttribute('href')));
  assert.deepEqual(hrefs, ['#/lab/riffs', '#/lab/noise', '#/lab/pedals']);
  assert.ok((await page.locator('#view').innerText()).includes('REC IDÉE'));
  assert.equal(await page.locator('a.space').count(), 0, 'les espaces sont discrets : plus sur l’accueil');
  assert.equal(await page.locator('a.homebar__resume').count(), 0);
  await page.evaluate(async () => { const db = await import('./js/lib/db.js'); await db.save('riffs', { title: 'ANCIEN', takes: [], photos: [] }); await new Promise((r) => setTimeout(r, 20)); await db.save('songs', { title: 'DERNIER MORCEAU', sections: [] }); });
  await go(page, '#/inexistant'); await go(page, '#/');
  assert.match(await page.locator('a.homebar__resume').innerText(), /REPRENDRE · MORCEAU[\s\S]*DERNIER MORCEAU/);
  for (const [href, t] of [['#/lab/pedals', 'TIRER UN PÉDALIER'], ['#/lab/outils', 'FORENSICS']]) { await go(page, href); await page.getByText(t).first().waitFor(); }
}));

await test('responsive : barre d’onglets en bas sur mobile, menu latéral sur bureau', () => withPage(async (page) => {
  const nav = await page.locator('#nav').boundingBox();
  assert.ok(nav.x < 5 && nav.width > 200 && nav.width < 300, `menu latéral attendu : ${JSON.stringify(nav)}`);
  await page.setViewportSize({ width: 412, height: 860 });
  await page.waitForTimeout(150);
  const m = await page.locator('#nav').boundingBox();
  assert.ok(m.width >= 410 && m.y > 700 && m.height < 100, `barre du bas attendue : ${JSON.stringify(m)}`);
  assert.equal(await page.locator('.brand').isVisible(), false);
  assert.equal(await page.locator('.nav__item:visible').count(), 4);
}));

await test('mobile 412 px : aucun débordement horizontal sur toutes les pages (avec données)', () => withPage({ viewport: { width: 412, height: 860 }, mobile: true }, async (page) => {
  const seed = await page.evaluate(async () => {
    const db = await import('./js/lib/db.js');
    const p = await db.save('projects', { title: 'ON YOUR KNEES — DÉMO LONGUE POUR TESTER LE RETOUR À LA LIGNE', space: 'monastr', status: 'EN COURS', tags: [], bpm: 70, notes: '' });
    const r = await db.save('riffs', { title: 'Un riff au titre vraiment beaucoup trop long pour tenir sur une seule ligne mobile', projectId: p.id, space: 'monastr', tuning: 'dropC', bpm: 62, keyRoot: 0, keyScale: 'phrygian', tags: ['doom'], chords: 'C5 Db5 Eb5', tab: '', notes: '', takes: [], favorite: true });
    const g = await db.save('gear', { name: 'Big Muff', brand: 'EHX', category: 'pedal', status: 'EN SERVICE', notes: '', photoId: null, controls: [{ id: 'c1', name: 'Sustain', min: 0, max: 10 }, { id: 'c2', name: 'Tone', min: 0, max: 10 }, { id: 'c3', name: 'Volume', min: 0, max: 10 }, { id: 'c4', name: 'Gate', min: 0, max: 10 }, { id: 'c5', name: 'Mid', min: 0, max: 10 }, { id: 'c6', name: 'Fuzz', min: 0, max: 10 }] });
    const c = await db.save('configs', { name: 'MUR DOOM', space: 'monastr', tags: [], guitarId: null, tuning: 'dropC', pickup: '', chain: [{ gearId: g.id, on: true, values: {}, note: '' }], notes: '', refTakes: [], favorite: true });
    const c2 = await db.save('configs', { name: 'MUR DOOM 2', space: null, tags: [], guitarId: null, tuning: 'dropC', pickup: 'x', chain: [], notes: '', refTakes: [], favorite: false });
    const e = await db.save('experiments', { title: 'Expérience', type: 'harmonic', space: null, riffId: r.id, payload: { root: 0, scale: 'phrygian', tuning: 'dropC', size: 2, chords: 'C5 Db5', bpm: 62 }, notes: '', takes: [], favorite: false });
    return { p: p.id, r: r.id, g: g.id, c: c.id, c2: c2.id, e: e.id };
  });
  const routes = ['#/', '#/vault', `#/vault/riff/${seed.r}`, `#/vault/project/${seed.p}`, '#/lab/harmonic', '#/lab/ab', '#/lab/analysis', '#/lab/journal', `#/lab/x/${seed.e}`, '#/archive/gear', `#/archive/gear/${seed.g}`, '#/archive/configs', `#/archive/config/${seed.c}`, `#/archive/compare?a=${seed.c}&b=${seed.c2}`, '#/space/monastr', '#/data'];
  for (const r of routes) {
    await go(page, r);
    await page.waitForTimeout(200);
    const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    assert.ok(o.sw <= o.cw + 1, `${r} : scrollWidth ${o.sw} > ${o.cw}`);
  }
}));

// =====================================================================================
await test('riff : création, modification, rechargement → les données persistent', () => withPage(async (page) => {
  await newRiffViaUi(page, 'MUR DE CENDRES');
  await page.getByLabel('ACCORDAGE', { exact: true }).selectOption('dropC');
  await page.getByLabel('TEMPO (BPM)').fill('62');
  await page.getByLabel('TAGS').fill('doom, lent, doom');
  await page.getByLabel('ACCORDS', { exact: true }).fill('C5 Db5 Eb5');
  await page.getByLabel('Notes').fill('Ouverture, grosse reverb.');
  await saved(page);
  await page.reload();
  await page.waitForSelector('input.titleinput');
  assert.equal(await page.inputValue('input.titleinput'), 'MUR DE CENDRES');
  assert.equal(await page.getByLabel('ACCORDAGE', { exact: true }).inputValue(), 'dropC');
  assert.equal(await page.getByLabel('TEMPO (BPM)').inputValue(), '62');
  assert.equal(await page.getByLabel('TAGS').inputValue(), 'doom, lent');
  assert.equal(await page.getByLabel('Notes').inputValue(), 'Ouverture, grosse reverb.');
  await go(page, '#/vault');
  const row = await page.locator('.ledger__row').first().innerText();
  assert.match(row, /MUR DE CENDRES/i); assert.match(row, /Drop C/); assert.match(row, /62 BPM/);
}));

await test('riff : la modification est écrite même si on quitte la page aussitôt (pas d’attente d’autosave)', () => withPage(async (page) => {
  await newRiffViaUi(page, 'AVANT');
  await page.fill('input.titleinput', 'APRÈS RAPIDE');
  await go(page, '#/vault'); // quitte avant la fin du délai d'autosave de 600 ms
  await page.waitForTimeout(300);
  assert.equal(await db(page, `(await db.getAll('riffs'))[0].title`), 'APRÈS RAPIDE');
}));

await test('riff : progression analysée — formes de power chords, accord inconnu signalé', () => withPage(async (page) => {
  await newRiffViaUi(page, 'PROG');
  await page.getByLabel('ACCORDAGE', { exact: true }).selectOption('dropD');
  await page.getByLabel('ACCORDS', { exact: true }).fill('D5 A5 Zz');
  assert.match(await page.locator('.chordchips').innerText(), /D5[\s\S]*power 0-0-0/);
  assert.match(await page.locator('.chordchips').innerText(), /A5[\s\S]*power 7-7-7/);
  assert.match(await page.locator('.note').first().innerText(), /Non reconnu : Zz/);
  await page.getByLabel('ACCORDS', { exact: true }).fill('E5');
  await page.getByRole('button', { name: '+2' }).click();
  assert.equal(await page.getByLabel('ACCORDS', { exact: true }).inputValue(), 'F#5');
}));

await test('riff : recherche, favoris, duplication, projet', () => withPage(async (page) => {
  await newRiffViaUi(page, 'SLUDGE LENT');
  await btn(page, '★ FAVORI').click();
  await openActions(page);
  await page.getByRole('button', { name: 'DUPLIQUER' }).click();
  await page.waitForFunction(() => /COPIE/.test(document.querySelector('input.titleinput')?.value || ''));
  await go(page, '#/vault');
  await rowsEq(page, 2);
  await page.getByLabel('Rechercher').fill('copie');
  await rowsEq(page, 1);
  await page.getByLabel('Rechercher').fill('');
  await rowsEq(page, 2); // la recherche est temporisée : attendre que le filtre soit levé
  await btn(page, '★ FAVORIS').click();
  await rowsEq(page, 1);
  // projet
  await page.getByRole('tab', { name: 'PROJETS' }).click();
  await btn(page, 'NOUVEAU PROJET').click();
  await page.waitForSelector('input.titleinput');
  await page.fill('input.titleinput', 'EP DÉMO'); await saved(page);
  await page.getByLabel('STATUT').selectOption('ENREGISTRÉ'); await saved(page);
  await btn(page, '+ RIFF').click();
  await page.waitForURL(/#\/vault\/riff\//); // la fiche projet a aussi un input.titleinput : on attend la navigation vers le riff
  await until(page, `(await db.getAll('riffs')).length === 3`); // l'original, sa copie et le nouveau riff du projet
  await go(page, '#/vault');
  await page.getByRole('tab', { name: 'PROJETS' }).click();
  assert.match(await page.locator('.ledger__row').first().innerText(), /EP DÉMO[\s\S]*ENREGISTRÉ[\s\S]*1 riffs/);
}));

await test('bibliothèque : filtres tag / tonalité / tempo / TAB / audio, tri, réinitialisation, pastille TAB', () => withPage(async (page) => {
  const NOW = Date.now();
  await db(page, `(async () => { const m = await import('./js/lib/models.js');
    await m.save('riffs', m.emptyRiff({ title: 'BÉTON ARMÉ', tags: ['crust', 'rapide'], bpm: 190, keyRoot: 4, space: 'monastr', favorite: true }));
    await m.save('riffs', m.emptyRiff({ title: 'MARÉE NOIRE', tags: ['doom', 'lent'], bpm: 55, keyRoot: 0, tuning: 'dropC', tabId: 'tab-fictif' }));
    await m.save('riffs', m.emptyRiff({ title: 'ÉCLAT DE ROUILLE', tags: ['Doom'], tuning: 'dropC', takes: ['blob-fictif'], space: 'plastmassa' }));
    return 1; })()`);
  await go(page, '#/vault'); await rowsEq(page, 3);
  assert.match(await page.locator('.ledger__row', { hasText: 'MARÉE NOIRE' }).innerText(), /TAB/, 'pastille TAB dans la liste');
  await page.locator('details.filters summary').click();
  await page.getByLabel('Tag', { exact: true }).selectOption('doom'); await rowsEq(page, 2);
  assert.equal(await page.getByLabel('Tag', { exact: true }).locator('option').count(), 5, 'doom et Doom fusionnés : 4 tags + « tous »');
  await page.getByLabel('Tempo minimum').fill('100'); await rowsEq(page, 0);
  await page.getByLabel('Tempo minimum').fill(''); await rowsEq(page, 2);
  await btn(page, 'AVEC AUDIO').click(); await rowsEq(page, 1);
  assert.match(await page.locator('.ledger__row').first().innerText(), /ÉCLAT/);
  await btn(page, 'TOUT RÉINITIALISER').click(); await rowsEq(page, 3);
  await page.getByLabel('Tonalité', { exact: true }).selectOption('0'); await rowsEq(page, 1);
  assert.match(await page.locator('.ledger__row').first().innerText(), /MARÉE/);
  await btn(page, 'TOUT RÉINITIALISER').click(); await rowsEq(page, 3);
  await page.getByLabel('Tri', { exact: true }).selectOption('bpm');
  await page.waitForFunction(() => /MARÉE/.test(document.querySelector('.ledger__row')?.textContent || ''));
  await page.getByLabel('Tri', { exact: true }).selectOption('title');
  await page.waitForFunction(() => /BÉTON/.test(document.querySelector('.ledger__row')?.textContent || ''));
  await page.getByLabel('Rechercher').fill('eclat rouille'); await rowsEq(page, 1);
  void NOW;
}));

await test('photos : ajout sur un riff, persistance, retrait annulable, corbeille avec le riff, copie sans photo', () => withPage(async (page) => {
  await newRiffViaUi(page, 'AVEC PHOTO');
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), btn(page, 'AJOUTER UNE PHOTO').click()]);
  await fc.setFiles(PHOTO);
  await page.waitForSelector('.photos__th img');
  await until(page, `(await db.getAll('blobs')).filter((b) => b.kind === 'image').length === 1`);
  const r0 = await db(page, `(await db.getAll('riffs'))[0]`); assert.equal(r0.photos.length, 1);
  await page.reload(); await page.waitForSelector('.photos__th img');
  assert.ok(await page.locator('.photos__th img').evaluate((i) => i.complete && i.naturalWidth > 0), 'image décodable après rechargement');
  // retrait puis annulation
  await page.locator('.photos__th').click();
  await page.locator('dialog.modal').getByRole('button', { name: 'RETIRER', exact: true }).click();
  await page.waitForSelector('.photos__th', { state: 'detached' });
  assert.equal((await db(page, `(await db.getAll('riffs'))[0]`)).photos.length, 0);
  await page.locator('.toast button', { hasText: 'ANNULER' }).last().click();
  await page.waitForSelector('.photos__th img');
  // la copie ne partage pas les photos de l'original
  await openActions(page);
  await page.locator('button.btn:not(.btn--sm)', { hasText: /^DUPLIQUER$/ }).click();
  await page.waitForFunction(() => /COPIE/.test(document.querySelector('input.titleinput')?.value || ''));
  const riffs = await db(page, `(await db.getAll('riffs'))`);
  assert.equal(riffs.find((r) => /COPIE/.test(r.title)).photos.length, 0);
  // suppression de l'original : la photo part en corbeille, puis revient avec le riff
  await go(page, `#/vault/riff/${riffs.find((r) => !/COPIE/.test(r.title)).id}`); await page.waitForSelector('.photos__th img');
  await openActions(page);
  await page.locator('button.btn:not(.btn--sm)', { hasText: /^SUPPRIMER$/ }).click();
  await page.locator('dialog.modal').getByRole('button', { name: 'SUPPRIMER', exact: true }).click();
  await until(page, `(await db.getAll('blobs')).filter((b) => b.kind === 'image').length === 0`);
  await go(page, '#/data');
  await page.locator('.ledger__row', { hasText: 'AVEC PHOTO' }).first().getByRole('button', { name: 'RESTAURER' }).click();
  await until(page, `(await db.getAll('blobs')).filter((b) => b.kind === 'image').length === 1`);
}));

await test('espaces : un riff rattaché à MONASTR apparaît dans son espace et pas dans PLASTMASSA', () => withPage(async (page) => {
  await newRiffViaUi(page, 'POUR MONASTR');
  await page.getByLabel('ESPACE', { exact: true }).selectOption('monastr'); await saved(page);
  await go(page, '#/space/monastr');
  assert.match(await page.locator('#view').innerText(), /RIFFS \(1\)[\s\S]*POUR MONASTR/);
  await go(page, '#/space/plastmassa');
  assert.match(await page.locator('#view').innerText(), /RIFFS \(0\)/);
  // les espaces sont discrets : plus de carte sur l'accueil, filtre ESPACE dans la bibliothèque
  await go(page, '#/vault'); await page.getByLabel('Espace', { exact: true }).selectOption('monastr'); await rowsEq(page, 1);
}));

// =====================================================================================
await test('enregistrement micro : prise réelle (MediaRecorder), lecteur, forme d’onde, persistance', () => withPage(async (page) => {
  await newRiffViaUi(page, 'REC TEST');
  await btn(page, 'ENREGISTRER').click();
  await page.waitForSelector('.recbar');
  await page.waitForTimeout(2600);
  assert.match(await page.locator('.recbar__t').innerText(), /00:0[1-3]/);
  await page.getByRole('button', { name: '■ ARRÊTER' }).click();
  await page.waitForSelector('.take canvas');
  const info = await db(page, `(await db.getAll('blobs')).map(b => ({ size: b.size, dur: b.duration, mime: b.mime, peaks: b.peaks?.length }))`);
  assert.equal(info.length, 1);
  assert.ok(info[0].size > 4000, `taille ${info[0].size}`);
  assert.ok(info[0].dur > 2 && info[0].dur < 4.5, `durée ${info[0].dur}`);
  assert.match(info[0].mime, /^audio\//);
  assert.equal(info[0].peaks, 600);
  assert.equal(await db(page, `(await db.getAll('riffs'))[0].takes.length`), 1);
  assert.equal(await db(page, `(await db.getChunkSessions()).length`), 0, 'les tampons de récupération doivent être nettoyés après un arrêt normal');
  await page.reload();
  await page.waitForSelector('.take canvas');
  assert.equal(await page.locator('.take').count(), 1);
}));

await test('enregistrement : lecture réelle (currentTime avance), pause', () => withPage(async (page) => {
  await newRiffViaUi(page, 'LECTURE');
  await importTake(page, WAV_A);
  await page.getByRole('button', { name: 'Lecture', exact: true }).first().click();
  await page.waitForFunction(() => /PAUSE/.test(document.querySelector('.player__bar .btn')?.textContent || ''));
  await page.waitForTimeout(900);
  const t = await page.locator('.player__time').first().innerText();
  assert.match(t, /00:0[0-3] \/ 00:03/, t);
  await page.getByRole('button', { name: 'Pause', exact: true }).first().click();
  await page.waitForFunction(() => /LIRE/.test(document.querySelector('.player__bar .btn')?.textContent || ''));
}));

await test('raccourci REC (espace MONASTR) : crée le riff et démarre l’enregistrement tout seul', () => withPage(async (page) => {
  await go(page, '#/space/monastr');
  await page.getByRole('button', { name: /ENREGISTRER POUR MONASTR/ }).click();
  await page.waitForSelector('.recbar', { timeout: 6000 });
  assert.equal(await db(page, `(await db.getAll('riffs'))[0].space`), 'monastr');
  assert.match(await db(page, `(await db.getAll('riffs'))[0].title`), /^IDÉE \d\d\/\d\d \d\d:\d\d$/);
  await page.waitForTimeout(1800);
  await page.getByRole('button', { name: '■ ARRÊTER' }).click();
  await page.waitForSelector('.take canvas');
  assert.ok(!page.url().includes('rec=1'), 'le paramètre rec=1 doit être retiré de l’URL (pas de redémarrage au rechargement)');
}));

await test('perte de données : quitter la page en plein enregistrement conserve la prise', () => withPage(async (page) => {
  await page.getByRole('button', { name: /REC IDÉE/ }).click();
  await page.waitForSelector('.recbar');
  await page.waitForTimeout(1800);
  await page.locator('.nav__item[href="#/vault"]').click(); // navigation en plein enregistrement
  await until(page, `(await db.getAll('blobs')).length === 1 && (await db.getAll('riffs'))[0]?.takes?.length === 1`);
  assert.equal(await db(page, `(await db.getAll('riffs'))[0].takes.length`), 1);
  assert.ok((await db(page, `(await db.getAll('blobs'))[0].size`)) > 2000);
}));

await test('perte de données : crash en plein enregistrement → prise récupérable au relancement', () => withPage(async (page, ctx) => {
  await page.getByRole('button', { name: /REC IDÉE/ }).click();
  await page.waitForSelector('.recbar');
  await page.waitForTimeout(3300); // ≥ 3 tampons d'une seconde écrits
  await page.close(); // « crash » : aucun arrêt propre
  const p2 = await ctx.newPage();
  await p2.goto(BASE);
  await p2.waitForSelector('.alert--warn');
  assert.match(await p2.locator('.alert--warn').innerText(), /enregistrement interrompu/i);
  assert.equal(await db(p2, `(await db.getAll('blobs')).length`), 0);
  await go(p2, '#/data');
  await p2.getByRole('button', { name: 'RÉCUPÉRER' }).click();
  await until(p2, `(await db.getAll('blobs')).length === 1`);
  const size = await db(p2, `(await db.getAll('blobs'))[0].size`);
  assert.ok(size > 3000, `taille récupérée ${size}`);
  assert.equal(await db(p2, `(await db.getChunkSessions()).length`), 0);
  await go(p2, '#/lab/analysis');
  assert.match(await p2.locator('select[aria-label="PRISE À ANALYSER"]').innerText(), /Récupéré/);
}));

await test('analyse d’une prise : niveaux, spectre, tempo, tonalité', () => withPage(async (page) => {
  await newRiffViaUi(page, 'ANALYSE');
  await importTake(page, WAV_A);
  await btn(page, 'ANALYSER').click();
  await page.waitForSelector('dialog.modal .kv');
  const t = await page.locator('dialog.modal').innerText();
  assert.match(t, /Crête\s+−?\d+\.\d dB/i, t.replace(/\n/g, ' | '));
  assert.match(t, /Centroïde\s+2\d\d Hz/i, 'un sinus à 220 Hz doit avoir un centroïde proche de 220 Hz\n' + t);
  assert.equal(await page.locator('dialog.modal .bars i').count(), 12); // chromagramme : 12 classes de hauteur
  // le spectre est un canvas thermique : il doit réellement contenir des pixels chauds (rampe orange/jaune sur les crêtes)
  await page.waitForFunction(() => { const cv = document.querySelector('dialog.modal .bars--thermal canvas'); if (!cv || !cv.width) return false; const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let lit = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 120 && d[i] > d[i + 2] + 20) lit++; return lit > 40; }, null, { timeout: 5000 });
  assert.match(t, /Niveau très bas|Crête/i);
}));

// =====================================================================================
await test('analyse approfondie : tempo, notes dominantes, accords, accordage avec confiance ; correction manuelle reportée dans la fiche', () => withPage(async (page) => {
  await newRiffViaUi(page, 'ANALYSE FINE');
  await importTake(page, WAV_RIFF);
  await btn(page, 'ANALYSER').click();
  await page.waitForSelector('dialog.modal .chordtl', { timeout: 30000 });
  const txt = await page.locator('dialog.modal').innerText();
  for (const label of ['Tempo ~', 'Variation du tempo', 'Chiffrage ~', 'Notes dominantes', 'Accordage ~', 'Accords ~', 'CORRECTION MANUELLE']) assert.ok(txt.toLowerCase().includes(label.toLowerCase()), `« ${label} » affiché`);
  assert.match(txt, /confiance/i);
  assert.match(await page.locator('dialog.modal .chordtl').innerText(), /A5/, 'power chord La5 reconnu');
  assert.match(txt, /notes dominantes\s*\n?\s*(A|E) \d+ %/i);
  const est = Number(await page.getByLabel('Tempo corrigé (BPM)').inputValue());
  assert.ok([50, 100, 200].some((b) => Math.abs(est - b) <= 3), `tempo estimé ${est}`);
  // correction : le tempo saisi à la main prime, puis report dans la fiche
  await page.getByLabel('Tempo corrigé (BPM)').fill('123');
  await btn(page, 'REPORTER LE TEMPO').click();
  await btn(page, 'REPORTER LES ACCORDS').click();
  await btn(page, 'REPORTER LA TONALITÉ').click();
  await page.locator('dialog.modal button.btn--solid', { hasText: 'FERMER' }).click();
  await saved(page);
  await page.reload(); await page.waitForSelector('input.titleinput');
  assert.equal(await page.getByLabel('TEMPO (BPM)').inputValue(), '123');
  assert.match(await page.getByLabel('ACCORDS', { exact: true }).inputValue(), /A5/);
  const r = await db(page, `(await db.getAll('riffs'))[0]`);
  assert.equal(r.bpm, 123); assert.ok([4, 9].includes(r.keyRoot), `tonique ${r.keyRoot} : La ou Mi (deux notes seulement : A5 est ambigu)`);
}));

await test('RIFF LAB harmonie : gamme, manche, degrés, progression, mouvements, sauvegarde', () => withPage(async (page) => {
  await go(page, '#/lab/harmonic');
  await page.getByLabel('TONIQUE').selectOption('4');
  await page.getByLabel('GAMME / MODE').selectOption('phrygian');
  const notes = (await page.locator('.display.h2').nth(1).innerText()).replace(/\s+/g, ' ').trim();
  assert.equal(notes, 'E F G A B C D');
  assert.ok((await page.locator('svg.fretboard .fb-note').count()) > 40);
  assert.equal(await page.locator('.degree button').count(), 7);
  await page.locator('.degree button').first().click();
  await page.locator('.degree button').nth(1).click();
  assert.equal(await page.locator('#lab-prog').inputValue(), 'E5 F5');
  assert.equal(await page.locator('.move').count(), 11);
  const first = await page.locator('.move').first().innerText();
  assert.match(first, /E5/); // retour à la tonique proposé en premier
  await page.locator('.move').first().click();
  assert.equal(await page.locator('#lab-prog').inputValue(), 'E5 F5 E5');
  await page.getByRole('button', { name: '▶ ÉCOUTER' }).click();
  await page.getByLabel('ACCORDAGE').selectOption('dropD');
  await btn(page, 'SAUVER DANS LE JOURNAL').click();
  await page.fill('#prompt-input', 'E phrygien — descente');
  await page.locator('dialog.modal').getByRole('button', { name: 'SAUVER' }).click();
  await until(page, `(await db.getAll('experiments')).length === 1`);
  await go(page, '#/lab/journal');
  assert.match(await page.locator('.ledger__row').first().innerText(), /E phrygien — descente[\s\S]*HARMONIE/i);
  await page.locator('.ledger__row').first().click();
  await page.waitForSelector('input.titleinput');
  await page.getByRole('link', { name: 'ROUVRIR DANS L’OUTIL' }).click();
  await page.waitForSelector('#lab-prog');
  assert.equal(await page.locator('#lab-prog').inputValue(), 'E5 F5 E5');
  assert.equal(await page.getByLabel('ACCORDAGE').inputValue(), 'dropD');
  assert.equal(await page.getByLabel('TONIQUE').inputValue(), '4');
}));

await test('RIFF LAB : « envoyer vers un riff » et « ouvrir dans le Lab » se répondent', () => withPage(async (page) => {
  await go(page, '#/lab/harmonic');
  await page.getByLabel('TONIQUE').selectOption('2');
  await page.locator('.degree button').first().click();
  await btn(page, 'ENVOYER VERS UN NOUVEAU RIFF').click();
  await page.waitForSelector('input.titleinput');
  assert.equal(await page.getByLabel('ACCORDS', { exact: true }).inputValue(), 'D5');
  await openActions(page);
  await page.getByRole('link', { name: 'OUVRIR DANS RIFF LAB' }).click();
  await page.waitForSelector('#lab-prog');
  assert.equal(await page.locator('#lab-prog').inputValue(), 'D5');
  assert.equal(await page.getByLabel('TONIQUE').inputValue(), '2');
}));

await test('RIFF LAB comparaison A/B : deux fichiers → mesures, écarts, spectres, texte', () => withPage(async (page) => {
  await go(page, '#/lab/ab');
  for (const [i, file] of [WAV_A, WAV_B].entries()) {
    const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'IMPORTER' }).nth(i).click()]);
    await fc.setFiles(file);
    await page.waitForTimeout(500);
  }
  await page.waitForSelector('table.data', { timeout: 15000 });
  assert.equal(await page.locator('tr.diff').count() >= 4, true, 'crête, RMS, centroïde et spectre doivent différer');
  const t = await page.locator('#view').innerText();
  assert.match(t, /B plus présent autour de 1\.[6-9] kHz/);
  assert.match(t, /A plus présent autour de 2\d\d Hz/);
  assert.equal(await page.locator('.bars').count(), 2); // un spectre par prise
}));

// =====================================================================================
await test('TONE ARCHIVE : matériel → configuration → réglages persistants → variante → comparaison', () => withPage(async (page) => {
  await go(page, '#/archive/gear');
  await btn(page, 'AJOUTER UN MATÉRIEL').click();
  await page.waitForSelector('input.titleinput');
  await page.fill('input.titleinput', 'Big Muff');
  await page.getByPlaceholder('Marque').fill('EHX');
  await saved(page);
  assert.equal(await page.locator('input[aria-label^="Nom du réglage"]').count(), 3); // Level, Tone, Drive
  await page.locator('input[aria-label="Nom du réglage 3"]').fill('Sustain'); await saved(page);

  await go(page, '#/archive/configs');
  await btn(page, 'NOUVELLE CONFIGURATION').click();
  await page.waitForSelector('input.titleinput');
  await page.fill('input.titleinput', 'MUR DOOM'); await saved(page);
  await page.getByLabel('Matériel à ajouter').selectOption({ label: 'PÉDALE · EHX Big Muff' });
  await btn(page, '+ AJOUTER').click();
  assert.equal(await page.locator('svg.knob').count(), 3);
  const k = page.locator('svg.knob').first();
  assert.equal(await k.getAttribute('aria-valuenow'), '5');
  await k.focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowUp');
  assert.equal(await k.getAttribute('aria-valuenow'), '7');
  await saved(page);
  await page.reload();
  await page.waitForSelector('svg.knob');
  assert.equal(await page.locator('svg.knob').first().getAttribute('aria-valuenow'), '7');
  assert.equal(await page.locator('svg.knob').nth(2).getAttribute('aria-label'), 'Sustain');

  await page.getByRole('button', { name: 'DUPLIQUER EN VARIANTE' }).click();
  await page.waitForFunction(() => /VARIANTE/.test(document.querySelector('input.titleinput')?.value || ''));
  const kv = page.locator('svg.knob').first();
  assert.equal(await kv.getAttribute('aria-valuenow'), '7', 'la variante hérite des réglages');
  await kv.focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowDown');
  assert.equal(await kv.getAttribute('aria-valuenow'), '4');
  await saved(page);
  await page.getByLabel('MICRO / POSITION').fill('manche'); await saved(page);

  await page.getByRole('link', { name: 'COMPARER AVEC…' }).click();
  await page.waitForSelector('select[aria-label="Configuration A"]');
  await page.locator('select[aria-label="Configuration B"]').selectOption({ label: 'MUR DOOM' });
  await page.waitForSelector('table.data');
  const diffs = await page.locator('tr.diff').allInnerTexts();
  assert.equal(diffs.length, 2, diffs.join(' | '));
  assert.ok(diffs.some((d) => /Micro/.test(d) && /manche/.test(d)));
  assert.ok(diffs.some((d) => /Level/.test(d) && /4/.test(d) && /7/.test(d)));
  assert.match(await page.locator('h2.display').filter({ hasText: 'DIFFÉRENCE' }).innerText(), /2 DIFFÉRENCES/);
}));

await test('TONE ARCHIVE : ordre de la chaîne, ON/OFF, matériel supprimé signalé', () => withPage(async (page) => {
  const g = await page.evaluate(async () => {
    const db = await import('./js/lib/db.js');
    const a = await db.save('gear', { name: 'Fuzz', brand: '', category: 'pedal', status: 'EN SERVICE', notes: '', photoId: null, controls: [] });
    const b = await db.save('gear', { name: 'Ampli', brand: '', category: 'amp', status: 'EN SERVICE', notes: '', photoId: null, controls: [] });
    const c = await db.save('configs', { name: 'CHAÎNE', tags: [], guitarId: null, tuning: 'standard', pickup: '', chain: [{ gearId: a.id, on: true, values: {} }, { gearId: b.id, on: true, values: {} }], notes: '', refTakes: [], favorite: false });
    return { a: a.id, c: c.id };
  });
  await go(page, `#/archive/config/${g.c}`);
  assert.match((await page.locator('.link .ledger__title').allInnerTexts()).join(','), /FUZZ,AMPLI/i);
  await page.getByRole('button', { name: 'Descendre' }).first().click();
  assert.match((await page.locator('.link .ledger__title').allInnerTexts()).join(','), /AMPLI,FUZZ/i);
  await page.locator('.link').first().getByRole('button', { name: 'ON', exact: true }).click();
  await saved(page);
  const chain = await db(page, `(await db.getAll('configs'))[0].chain.map(l => l.on)`);
  assert.deepEqual(chain, [false, true]);
  await db(page, `await db.trash('gear', '${g.a}')`);
  await page.reload();
  await page.waitForSelector('.link');
  assert.match(await page.locator('.link').nth(1).innerText(), /SUPPRIMÉ/);
}));

// =====================================================================================
await test('sauvegarde : export ZIP → contenu exact → effacement total → import → audio identique octet pour octet', () => withPage({ noPicker: true }, async (page) => {
  await newRiffViaUi(page, 'POUR EXPORT');
  await importTake(page, WAV_B);
  await go(page, '#/archive/gear'); await btn(page, 'AJOUTER UN MATÉRIEL').click(); await page.waitForSelector('input.titleinput'); await page.fill('input.titleinput', 'Pédale X'); await saved(page);
  await go(page, '#/data');
  const [dl] = await Promise.all([page.waitForEvent('download'), btn(page, 'EXPORTER UNE SAUVEGARDE').click()]);
  assert.match(dl.suggestedFilename(), /^bubu-larsen-\d{8}-\d{4}\.backup\.zip$/);
  const zipPath = join(TMP, 'export.zip');
  await dl.saveAs(zipPath);

  const files = await unzip(new Blob([readFileSync(zipPath)]));
  const names = files.map((f) => f.name);
  assert.ok(names.includes('manifest.json') && names.includes('data/riffs.json') && names.includes('data/gear.json') && names.includes('data/blobs.json'), names.join());
  const manifest = JSON.parse(new TextDecoder().decode(files.find((f) => f.name === 'manifest.json').bytes));
  assert.equal(manifest.format, 'underground-studio-backup');
  assert.equal(manifest.counts.riffs, 1); assert.equal(manifest.counts.gear, 1); assert.equal(manifest.counts.blobs, 1);
  const audio = files.find((f) => f.name.startsWith('blobs/'));
  assert.equal(sha(Buffer.from(audio.bytes)), sha(readFileSync(WAV_B)), 'l’audio exporté doit être identique au fichier d’origine');

  // effacement complet de la base, comme une réinstallation
  await db(page, `await db.closeAndDelete()`);
  await page.reload(); await page.waitForSelector('#view h1');
  assert.equal(await db(page, `(await db.counts()).riffs`), 0);

  await go(page, '#/data');
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), btn(page, 'IMPORTER UNE SAUVEGARDE').click()]);
  await fc.setFiles(zipPath);
  await page.waitForSelector('dialog.modal');
  assert.match(await page.locator('dialog.modal').innerText(), /FUSIONNER/);
  await page.locator('dialog.modal').getByRole('button', { name: 'IMPORTER', exact: true }).click();
  await until(page, `(await db.counts()).blobs === 1`);
  const c = await db(page, `await db.counts()`);
  assert.equal(c.riffs, 1); assert.equal(c.gear, 1); assert.equal(c.blobs, 1);
  const h = await page.evaluate(async () => { const db = await import('./js/lib/db.js'); const b = (await db.getAll('blobs'))[0]; const d = new Uint8Array(await crypto.subtle.digest('SHA-256', await b.blob.arrayBuffer())); return [...d].map((x) => x.toString(16).padStart(2, '0')).join(''); });
  assert.equal(h, sha(readFileSync(WAV_B)), 'audio restauré identique octet pour octet');
  assert.equal(await db(page, `(await db.getAll('riffs'))[0].title`), 'POUR EXPORT');

  // second import en fusion : aucun doublon
  await go(page, '#/data');
  const [fc2] = await Promise.all([page.waitForEvent('filechooser'), btn(page, 'IMPORTER UNE SAUVEGARDE').click()]);
  await fc2.setFiles(zipPath);
  await page.waitForSelector('dialog.modal');
  await page.locator('dialog.modal').getByRole('button', { name: 'IMPORTER', exact: true }).click();
  // le toast du premier import peut encore être affiché : on attend celui du second
  await page.locator('.toast', { hasText: /Import terminé/ }).filter({ hasText: /0 ajoutés/ }).waitFor({ timeout: 8000 });
  assert.deepEqual(await db(page, `await db.counts()`), c);
}));

await test('sauvegarde : fichier invalide et archive corrompue refusés sans toucher aux données', () => withPage(async (page) => {
  await newRiffViaUi(page, 'INTACT');
  const bad = join(TMP, 'faux.zip'); writeFileSync(bad, 'ceci n’est pas un zip');
  await go(page, '#/data');
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), btn(page, 'IMPORTER UNE SAUVEGARDE').click()]);
  await fc.setFiles(bad);
  await page.waitForSelector('.toast--err');
  assert.match(await page.locator('.toast--err').innerText(), /ZIP valide/);
  assert.equal(await db(page, `(await db.getAll('riffs'))[0].title`), 'INTACT');
}));

await test('instantanés : restauration d’un état antérieur ; corbeille : suppression puis restauration', () => withPage(async (page) => {
  await newRiffViaUi(page, 'VERSION 1');
  await go(page, '#/data');
  await btn(page, 'CRÉER UN INSTANTANÉ').click();
  await page.waitForSelector('.ledger__row');
  await go(page, '#/vault'); await page.locator('.ledger__row').first().click();
  await page.waitForSelector('input.titleinput'); await page.fill('input.titleinput', 'VERSION 2'); await saved(page);
  await go(page, '#/data');
  await page.locator('.ledger__row').filter({ hasText: 'manuel' }).first().getByRole('button', { name: 'RESTAURER' }).click();
  await page.locator('dialog.modal').getByRole('button', { name: 'RESTAURER', exact: true }).click();
  await page.waitForTimeout(600);
  assert.equal(await db(page, `(await db.getAll('riffs'))[0].title`), 'VERSION 1');
  // corbeille
  await go(page, '#/vault'); await page.locator('.ledger__row').first().click();
  await page.waitForSelector('input.titleinput');
  await openActions(page);
  await page.getByRole('button', { name: 'SUPPRIMER' }).click();
  await page.locator('dialog.modal').getByRole('button', { name: 'SUPPRIMER', exact: true }).click();
  await until(page, `(await db.getAll('riffs')).length === 0`);
  await page.waitForURL(/#\/vault$/); // la fiche d'un riff sans prise contient déjà un .empty : on attend le retour à la liste
  await page.waitForSelector('#view .empty');
  assert.equal(await db(page, `(await db.getAll('riffs')).length`), 0);
  await go(page, '#/data');
  assert.match(await page.locator('#view').innerText(), /CORBEILLE \(1\)/);
  await page.locator('.ledger__row').filter({ hasText: 'supprimé le' }).getByRole('button', { name: 'RESTAURER' }).click();
  await page.waitForTimeout(500);
  assert.equal(await db(page, `(await db.getAll('riffs'))[0].title`), 'VERSION 1');
}));

await test('suppression d’un riff avec prise : la prise suit dans la corbeille et revient avec lui', () => withPage(async (page) => {
  await newRiffViaUi(page, 'AVEC PRISE');
  await importTake(page, WAV_A);
  await openActions(page);
  await page.getByRole('button', { name: 'SUPPRIMER' }).last().click();
  await page.locator('dialog.modal').getByRole('button', { name: 'SUPPRIMER', exact: true }).click();
  await until(page, `(await db.getAll('riffs')).length === 0`);
  await page.waitForURL(/#\/vault$/); // la fiche d'un riff sans prise contient déjà un .empty : on attend le retour à la liste
  await page.waitForSelector('#view .empty');
  assert.equal(await db(page, `(await db.getAll('blobs')).length`), 0);
  assert.equal(await db(page, `(await db.getAll('blobs', { deleted: 'only' })).length`), 1);
  await page.locator('.toast button', { hasText: 'ANNULER' }).click();
  await page.waitForSelector('.take canvas');
  assert.equal(await db(page, `(await db.getAll('blobs')).length`), 1);
  // second chemin : suppression puis restauration depuis la corbeille de la page SAUVEGARDES
  await openActions(page);
  await page.getByRole('button', { name: 'SUPPRIMER' }).last().click();
  await page.locator('dialog.modal').getByRole('button', { name: 'SUPPRIMER', exact: true }).click();
  await until(page, `(await db.getAll('riffs')).length === 0`);
  await page.waitForURL(/#\/vault$/); // la fiche d'un riff sans prise contient déjà un .empty : on attend le retour à la liste
  await page.waitForSelector('#view .empty');
  await go(page, '#/data');
  await page.locator('.ledger__row', { hasText: 'AVEC PRISE' }).getByRole('button', { name: 'RESTAURER' }).click();
  await until(page, `(await db.getAll('blobs')).length === 1 && (await db.getAll('riffs')).length === 1`);
  await go(page, `#/vault/riff/${(await ids(page, 'riffs'))[0]}`);
  await page.waitForSelector('.take canvas');
}));

// =====================================================================================
// ---------- éditeur de tablatures ----------
const tabWhen = (page, pred, timeout) => until(page, `await (async () => { const rid = location.hash.split('/').pop(); const r = (await db.getAll('tabs')).find((x) => !x.deletedAt && x.riffId === rid); const t = r && r.data; return t && (${pred}) ? t : null; })()`, timeout);
const focusEd = (page) => page.locator('.tabed').first().focus();
const keys = async (page, ...ks) => { for (const k of ks) await page.keyboard.press(k); };
const tbtn = (page, title) => page.locator(`.tabed button[title="${title}"]`);
const tabText = (page) => page.$$eval('.tabed .tn-t', (els) => els.map((e) => e.textContent));
const frets = (b) => Object.fromEntries(b.notes.map((n) => [n.s, n.f]));
const sumDur = (m) => m.beats.reduce((a, b) => a + b.dur, 0);
async function newTabViaUi(page, title) {
  await newRiffViaUi(page, title);
  await btn(page, 'NOUVELLE TABLATURE').click();
  await page.waitForSelector('.tabed svg.tm');
  await focusEd(page);
}
async function askPrompt(page, value) {
  await page.waitForSelector('#prompt-input');
  await page.fill('#prompt-input', value);
  await page.keyboard.press('Enter');
  await page.waitForSelector('#prompt-input', { state: 'detached' });
}

await test('TAB : création liée au riff, saisie clavier / pavé / manche, accord, silence, durée, annuler / rétablir, persistance', () => withPage(async (page) => {
  await newTabViaUi(page, 'TAB SAISIE');
  const rec = await until(page, `(await db.getAll('tabs')).find((t) => !t.deletedAt)`);
  const riff = await db(page, `(await db.getAll('riffs'))[0]`);
  assert.equal(riff.tabId, rec.id); assert.equal(rec.riffId, riff.id);
  assert.equal(rec.data.tuning.length, 6); assert.equal(rec.data.measures.length, 4);
  await btn(page, 'AVANCE AUTO').click(); await focusEd(page);
  assert.equal(await btn(page, 'AVANCE AUTO').getAttribute('aria-pressed'), 'false');
  await keys(page, 'ArrowDown', 'ArrowDown', '0', 'ArrowRight', '0', 'ArrowRight', '3', 'ArrowRight', '5', 'ArrowRight', '1', '2', 'ArrowRight', '5', 'ArrowUp', '7', 'ArrowRight', '9', 'z', ']', '4');
  await page.locator('.tabed .neck .nk-hit[data-s="4"][data-f="8"]').click();
  await page.locator('.tabed__keypad [data-fret="15"]').click();
  let t = await tabWhen(page, `t.measures[0].beats.length === 7 && t.measures[0].beats[6].notes.some((n) => n.f === 15)`);
  const m = t.measures[0].beats;
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => frets(m[i])), [{ 0: 0 }, { 0: 0 }, { 0: 3 }, { 0: 5 }, { 0: 12 }], 'saisie clavier, nombre à deux chiffres compris');
  assert.deepEqual(frets(m[5]), { 0: 5, 1: 7 }, 'accord : deux notes sur le même temps');
  assert.deepEqual(frets(m[6]), { 1: 4, 4: 15 }, 'case au clavier + case au manche remplacée par le pavé');
  assert.equal(m[6].dur, 48, 'durée changée avec ]');
  assert.equal(sumDur(t.measures[0]), 192, 'la mesure reste complète (4/4)');
  assert.ok(!m.some((b) => b.notes.some((n) => n.f === 9)), 'le 9 effacé par Z a disparu');
  // annuler / rétablir
  await focusEd(page); await keys(page, 'Control+z');
  t = await tabWhen(page, `t.measures[0].beats[6].notes.some((n) => n.s === 4 && n.f === 8)`);
  assert.equal(t.measures[0].beats[6].notes.length, 2);
  await keys(page, 'Control+Shift+z');
  await tabWhen(page, `t.measures[0].beats[6].notes.some((n) => n.s === 4 && n.f === 15)`);
  // persistance
  await page.reload(); await page.waitForSelector('.tabed svg.tm');
  const shown = await tabText(page);
  for (const v of ['0', '3', '5', '12', '7', '4', '15']) assert.ok(shown.includes(v), `« ${v} » affiché après rechargement (${shown.join(' ')})`);
  // avance automatique (réactivée par défaut après rechargement)
  await focusEd(page);
  await keys(page, 'Home', '2');
  await page.waitForFunction(() => /TEMPS 2 /.test(document.querySelector('.tabed__status')?.textContent || ''), null, { timeout: 4000 });
}));

await test('TAB : techniques, accords nommés, barré, rendu et enregistrement', () => withPage(async (page) => {
  await newTabViaUi(page, 'TAB TECHNIQUES');
  await btn(page, 'AVANCE AUTO').click(); await focusEd(page);
  await keys(page, 'ArrowDown', 'ArrowDown', '0', 'm', 'ArrowRight', '7', 'b', 'v', 'ArrowRight', '5', 'o', 'ArrowRight', '3', 'h', 'ArrowRight', '5', 'ArrowRight', '2', 'g', 'ArrowRight', '0', 'ArrowUp', '2', 'ArrowUp', '2');
  await tbtn(page, 'Barré sur ce temps').click();
  await tbtn(page, 'Nom d’accord au-dessus du temps').click();
  await askPrompt(page, 'E5');
  const t = await tabWhen(page, `t.measures[0].beats[6]?.barre && t.measures[0].beats[6].chord === 'E5'`);
  const b = t.measures[0].beats;
  assert.equal(b[0].notes[0].pm, true, 'palm mute');
  assert.equal(b[1].notes[0].bend.to, 1, 'bend d’un ton');
  assert.equal(b[1].notes[0].vib, true, 'vibrato');
  assert.equal(b[2].notes[0].harm, 'nat', 'harmonique naturelle');
  assert.equal(b[3].notes[0].link, 'h', 'hammer-on');
  assert.equal(b[5].notes[0].ghost, true, 'note fantôme');
  assert.equal(b[6].notes.length, 3, 'accord à trois cordes');
  assert.ok(await page.locator('.tabed .tn.is-pm').count() >= 1, 'palm mute visible dans le rendu');
  // suppression d'une technique : même touche
  await focusEd(page); await keys(page, 'Home', 'm');
  const t2 = await tabWhen(page, `!t.measures[0].beats[0].notes[0].pm`);
  assert.equal(t2.measures[0].beats[0].notes[0].pm, undefined);
  // technique sans note : message, aucune modification
  await keys(page, 'End', 'ArrowRight', 'ArrowRight', 'm');
  await page.getByText('Pose d’abord une note').waitFor();
}));

await test('TAB : mesures (dupliquer, copier / coller, déplacer, supprimer), reprise ×N, section, tempo, chiffrage', () => withPage(async (page) => {
  await newTabViaUi(page, 'TAB STRUCTURE');
  await btn(page, 'AVANCE AUTO').click(); await focusEd(page);
  await keys(page, '3');
  await page.locator('.tabed__more summary').click(); // outils de mesures et de structure : repliés par défaut
  await tbtn(page, 'Dupliquer après la sélection').click();
  let t = await tabWhen(page, `t.measures.length === 5`);
  assert.equal(t.measures[1].beats[0].notes[0].f, 3, 'la mesure dupliquée contient la note');
  // reprise (la sélection est la mesure dupliquée, index 1)
  await tbtn(page, 'Reprise sur la sélection').click();
  t = await tabWhen(page, `t.measures[1].repeatStart && t.measures[1].repeatEnd === 2`);
  await tbtn(page, 'Nombre de passages').click();
  t = await tabWhen(page, `t.measures[1].repeatEnd === 3`);
  await tbtn(page, 'Reprise sur la sélection').click();
  t = await tabWhen(page, `!t.measures[1].repeatStart && !t.measures[1].repeatEnd`);
  // section posée puis retirée avec un champ vide
  await page.locator('.tabed button[title^="Nommer la sélection"]').click(); await askPrompt(page, 'Riff A');
  t = await tabWhen(page, `(t.sections || []).some((s) => s.name === 'Riff A' && s.from === 1)`);
  await page.locator('.tabed button[title^="Nommer la sélection"]').click(); await askPrompt(page, '');
  t = await tabWhen(page, `!(t.sections || []).length`);
  // tempo local posé puis retiré
  await tbtn(page, 'Changement de tempo ici').click(); await askPrompt(page, '140');
  t = await tabWhen(page, `t.measures[1].tempo === 140`);
  await tbtn(page, 'Changement de tempo ici').click(); await askPrompt(page, '');
  t = await tabWhen(page, `t.measures[1].tempo === undefined`);
  // chiffrage 7/8 : la mesure fait 7 croches ; format invalide refusé sans rien changer
  await tbtn(page, 'Changement de signature ici').click(); await askPrompt(page, '7/8');
  t = await tabWhen(page, `JSON.stringify(t.measures[1].timeSig) === '[7,8]'`);
  assert.equal(sumDur(t.measures[1]), 168, '7/8 = 7 croches');
  await tbtn(page, 'Changement de signature ici').click(); await askPrompt(page, 'abc');
  await page.getByText(/Format attendu/).waitFor();
  // copier / coller sur la mesure 3, puis déplacer et supprimer
  await tbtn(page, 'Copier (Ctrl+C)').click();
  await focusEd(page); await keys(page, 'PageDown', 'PageDown');
  await tbtn(page, 'Coller au curseur (Ctrl+V)').click();
  t = await tabWhen(page, `t.measures[3].beats[0].notes.length === 1 && JSON.stringify(t.measures[3].timeSig) === '[7,8]'`);
  const idBefore = t.measures[3].id;
  await tbtn(page, 'Déplacer à gauche').click();
  t = await tabWhen(page, `t.measures[2].id === '${idBefore}'`);
  await tbtn(page, 'Supprimer les mesures').click();
  t = await tabWhen(page, `t.measures.length === 4 && !t.measures.some((m) => m.id === '${idBefore}')`);
}));

await test('TAB lecture : le curseur avance et surligne les notes, boucle, arrêt, métronome, vitesse', () => withPage(async (page) => {
  await newTabViaUi(page, 'TAB LECTURE');
  await page.locator('.tabed__setup summary').click();
  await page.getByLabel('Tempo en BPM').fill('300'); await page.getByLabel('Tempo en BPM').press('Tab');
  await btn(page, 'AVANCE AUTO').click(); await btn(page, 'ÉCOUTE').click(); await focusEd(page);
  await keys(page, 'ArrowDown', 'ArrowDown');
  for (let i = 0; i < 8; i++) await keys(page, String(i % 4 === 0 ? 0 : 3), 'ArrowRight');
  await tabWhen(page, `t.tempo === 300 && t.measures[0].beats[7].notes.length === 1`);
  await page.getByLabel('Vitesse de lecture').selectOption('100');
  await btn(page, 'LECTURE').click();
  await btn(page, 'PAUSE').waitFor();
  await page.waitForFunction(() => document.querySelector('.tabed__clock')?.textContent !== '0:00' || !document.querySelector('.tabplay')?.hidden, null, { timeout: 4000 });
  await page.waitForSelector('.tabed .tb.is-playing', { timeout: 4000 });
  const x1 = await page.locator('.tabplay').evaluate((e) => parseFloat(e.style.left));
  await page.waitForTimeout(400);
  const x2 = await page.locator('.tabplay').evaluate((e) => parseFloat(e.style.left) || 0);
  assert.notEqual(x1, x2, 'la tête de lecture se déplace');
  // fin naturelle : retour à LECTURE (4 mesures à 300 BPM ≈ 3,2 s)
  await btn(page, 'LECTURE').waitFor({ timeout: 8000 });
  assert.equal(await page.locator('.tabed .tb.is-playing').count(), 0, 'plus de surbrillance à l’arrêt');
  // boucle : la lecture continue au-delà de la durée du morceau ; ARRÊT l’interrompt
  await btn(page, 'BOUCLE').click(); await btn(page, 'LECTURE').click(); await btn(page, 'PAUSE').waitFor();
  await page.waitForTimeout(4500);
  assert.ok(await btn(page, 'PAUSE').count(), 'toujours en lecture après un tour complet (boucle)');
  await btn(page, 'ARRÊT').click(); await btn(page, 'LECTURE').waitFor();
  // métronome, compte, vitesse
  for (const name of ['MÉTRONOME', 'COMPTE']) { const b = btn(page, name); const before = await b.getAttribute('aria-pressed'); await b.click(); assert.notEqual(await b.getAttribute('aria-pressed'), before, `${name} bascule`); }
  await page.getByLabel('Vitesse de lecture').selectOption('50');
  assert.equal(await page.getByLabel('Vitesse de lecture').inputValue(), '50');
}));

await test('TAB exports : TXT, MIDI, MusicXML, PDF, WAV, AIFF téléchargés et valides ; pertes signalées ; réimport TXT et MusicXML', () => withPage({ noPicker: true }, async (page) => {
  await newTabViaUi(page, 'TAB EXPORT');
  await btn(page, 'AVANCE AUTO').click(); await btn(page, 'ÉCOUTE').click(); await focusEd(page);
  await keys(page, 'ArrowDown', 'ArrowDown', '0', 'm', 'ArrowRight', '7', 'b', 'ArrowRight', '5', 'ArrowRight', '3');
  await tabWhen(page, `t.measures[0].beats[3].notes.length === 1`);
  const grab = async (label) => {
    const [dl] = await Promise.all([page.waitForEvent('download'), btn(page, label).click()]);
    const p = join(TMP, `${label}-${Date.now()}-${dl.suggestedFilename()}`); await dl.saveAs(p);
    return { name: dl.suggestedFilename(), bytes: readFileSync(p), path: p };
  };
  const head = (b, n) => Buffer.from(b.subarray(0, n)).toString('latin1');
  const txt = await grab('TXT'); assert.match(txt.name, /\.txt$/); const txtS = txt.bytes.toString('utf8');
  assert.match(txtS, /^[eEBGDA]\|?.*-/m, 'lignes de cordes'); assert.match(txtS, /P\.M\./); assert.match(txtS, /7b/);
  const mid = await grab('MIDI'); assert.equal(head(mid.bytes, 4), 'MThd'); assert.match(mid.name, /\.mid$/);
  await page.getByText('NON CONSERVÉ DANS CE FORMAT').first().waitFor();
  const xml = await grab('MUSICXML'); const xmlS = xml.bytes.toString('utf8'); assert.match(xmlS, /<score-partwise/); assert.match(xmlS, /<bend-alter>/);
  const pdf = await grab('PDF'); assert.equal(head(pdf.bytes, 8), '%PDF-1.4'); assert.match(Buffer.from(pdf.bytes.subarray(-16)).toString('latin1'), /%%EOF/);
  const wavF = await grab('WAV'); assert.equal(head(wavF.bytes, 4), 'RIFF'); assert.equal(head(wavF.bytes.subarray(8), 4), 'WAVE'); assert.ok(wavF.bytes.length > 40000);
  const aif = await grab('AIFF'); assert.equal(head(aif.bytes, 4), 'FORM'); assert.equal(head(aif.bytes.subarray(8), 4), 'AIFF');
  const nz = (bytes) => { const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); let n = 0; for (let i = 100; i + 2 < bytes.length; i += 3) if (v.getUint8(i + 2) !== 0 && v.getUint8(i + 2) !== 255) n++; return n; };
  assert.ok(nz(wavF.bytes) > 500, 'le WAV exporté contient du signal');
  // réimport : nouveau riff, nouvelle TAB, import du MusicXML puis d'un TXT classique
  await newTabViaUi(page, 'TAB REIMPORT');
  const fi = page.locator('input[aria-label="Importer une tablature"]');
  await fi.setInputFiles(xml.path);
  await tabWhen(page, `t.measures[0].beats.some((b) => b.notes.some((n) => n.f === 7 && n.bend))`);
  const asc = join(TMP, 'classique.txt');
  writeFileSync(asc, ['e|---------------|', 'B|---------------|', 'G|-----2---------|', 'D|---------------|', 'A|-3-----5-------|', 'E|---------------|'].join('\n') + '\n');
  await fi.setInputFiles(asc);
  await page.getByRole('button', { name: 'REMPLACER', exact: true }).click();
  const t = await tabWhen(page, `t.measures.some((m) => m.beats.some((b) => b.notes.some((n) => n.s === 1 && n.f === 5)))`);
  assert.ok(t.measures[0].beats.some((b) => b.notes.some((n) => n.s === 3 && n.f === 2)), 'corde de sol, case 2');
  // fichier invalide : refusé, tablature intacte
  const bad = join(TMP, 'faux.musicxml'); writeFileSync(bad, '<score-partwise><oops');
  await fi.setInputFiles(bad);
  await page.getByText(/Import impossible/).first().waitFor();
}));

await test('TAB : la duplication copie la tablature ; corbeille puis restauration du riff la suivent ; suppression de la tablature annulable', () => withPage(async (page) => {
  await newTabViaUi(page, 'TAB CASCADE');
  await btn(page, 'AVANCE AUTO').click(); await focusEd(page); await keys(page, '5');
  await tabWhen(page, `t.measures[0].beats[0].notes.length === 1`);
  await openActions(page);
  await page.locator('button.btn:not(.btn--sm)', { hasText: /^DUPLIQUER$/ }).click();
  await page.waitForFunction(() => /COPIE/.test(document.querySelector('input.titleinput')?.value || ''));
  await page.waitForSelector('.tabed svg.tm');
  const all = await db(page, `(await db.getAll('tabs')).filter((t) => !t.deletedAt)`);
  assert.equal(all.length, 2, 'la copie du riff a sa propre tablature');
  assert.notEqual(all[0].id, all[1].id); assert.notEqual(all[0].riffId, all[1].riffId);
  assert.equal(all[0].data.measures[0].beats[0].notes[0].f, 5); assert.equal(all[1].data.measures[0].beats[0].notes[0].f, 5);
  // supprimer la copie : sa tablature part en corbeille ; l'original garde la sienne
  await openActions(page);
  await page.locator('button.btn:not(.btn--sm)', { hasText: /^SUPPRIMER$/ }).click();
  await page.locator('dialog.modal').getByRole('button', { name: 'SUPPRIMER', exact: true }).click();
  await until(page, `(await db.getAll('riffs')).length === 1`);
  assert.equal(await db(page, `(await db.getAll('tabs')).filter((t) => !t.deletedAt).length`), 1);
  assert.equal(await db(page, `(await db.getAll('tabs', { deleted: 'only' })).length`), 1);
  // restauration depuis la corbeille de SAUVEGARDES
  await go(page, '#/data');
  await page.locator('.ledger__row', { hasText: 'COPIE' }).getByRole('button', { name: 'RESTAURER' }).click();
  await until(page, `(await db.getAll('riffs')).length === 2 && (await db.getAll('tabs')).filter((t) => !t.deletedAt).length === 2`);
  // suppression de la seule tablature (pas du riff) puis annulation
  await go(page, '#/vault'); await page.locator('.ledger__row').first().click(); await page.waitForSelector('.tabed svg.tm');
  await page.getByRole('button', { name: 'SUPPRIMER LA TABLATURE' }).click();
  await page.locator('dialog.modal').getByRole('button', { name: /SUPPRIMER|CONFIRMER/ }).last().click().catch(() => {});
  await until(page, `(await db.getAll('tabs')).filter((t) => !t.deletedAt).length === 1`);
  await page.locator('.toast button', { hasText: 'ANNULER' }).last().click();
  await until(page, `(await db.getAll('tabs')).filter((t) => !t.deletedAt).length === 2`);
  await page.waitForSelector('.tabed svg.tm');
}));

await test('TAB mobile 412 px : aucun débordement horizontal, cibles tactiles ≥ 44 px, portée défilable', () => withPage({ viewport: { width: 412, height: 860 }, mobile: true }, async (page) => {
  await newTabViaUi(page, 'TAB MOBILE');
  await page.locator('.tabed__setup summary').click(); await page.locator('.tabed__setup summary').click();
  const over = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  assert.ok(over.sw <= over.iw + 1, `débordement horizontal ${over.sw} > ${over.iw}`);
  const small = await page.$$eval('.tabed button:not([hidden]), .tabed select, .tabed summary', (els) => els.filter((e) => e.offsetParent && e.getBoundingClientRect().height < 43.5).map((e) => `${e.textContent.trim().slice(0, 12) || e.getAttribute('title')} ${Math.round(e.getBoundingClientRect().height)}`));
  assert.deepEqual(small, [], `cibles tactiles trop petites : ${small.join(', ')}`);
  const sc = await page.locator('.tabscroll').evaluate((e) => ({ cw: e.clientWidth, sw: e.scrollWidth, ox: getComputedStyle(e).overflowX }));
  assert.match(sc.ox, /auto|scroll/);
}));

await test('PWA : manifeste valide, icônes servies (PNG), thème et capacité d’installation', () => withPage(async (page) => {
  const res = await page.evaluate(async () => {
    const m = await (await fetch('manifest.webmanifest')).json();
    const icons = await Promise.all(m.icons.map(async (i) => { const r = await fetch(i.src); const b = new Uint8Array(await r.arrayBuffer()); return { src: i.src, sizes: i.sizes, purpose: i.purpose, ok: r.ok, png: b[0] === 0x89 && b[1] === 0x50, bytes: b.length }; }));
    return { m, icons, link: document.querySelector('link[rel=manifest]')?.getAttribute('href'), theme: document.querySelector('meta[name=theme-color]')?.content, apple: !!document.querySelector('link[rel=apple-touch-icon]') };
  });
  assert.equal(res.link, 'manifest.webmanifest');
  assert.equal(res.m.display, 'standalone'); assert.equal(res.m.background_color, '#11100F'); assert.equal(res.m.theme_color, '#11100F');
  assert.equal(res.m.start_url, './'); assert.equal(res.m.name, 'BUBU LARSEN');
  assert.ok(res.icons.some((i) => i.sizes === '192x192' && i.purpose === 'any') && res.icons.some((i) => i.sizes === '512x512' && i.purpose === 'any'));
  assert.ok(res.icons.some((i) => i.purpose === 'maskable'));
  for (const i of res.icons) assert.ok(i.ok && i.png && i.bytes > 1000, JSON.stringify(i));
  assert.equal(res.theme, '#11100F'); assert.ok(res.apple);
}));

await test('PWA hors ligne : service worker installé, tout précaché, l’app fonctionne sans réseau et garde ses données', () => withPage(async (page, ctx) => {
  await page.waitForFunction(() => navigator.serviceWorker?.controller || navigator.serviceWorker?.ready.then(() => true), null, { timeout: 15000 });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); // la page est maintenant contrôlée par le SW
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 8000 });
  const cached = await page.evaluate(async () => { const k = (await caches.keys()).find((x) => x.startsWith('bubu-larsen-')); return { name: k, n: (await (await caches.open(k)).keys()).length }; });
  assert.ok(cached.n >= 50, `précache : ${cached.n} entrées`);
  await newRiffViaUi(page, 'CRÉÉ EN LIGNE');

  await ctx.setOffline(true);
  await page.reload();
  await page.waitForSelector('#view h1, #view .formhead'); // on est sur la fiche d'un riff : pas de h1
  assert.equal(await page.locator('#nav-status').count(), 0, 'aucun message technique « hors ligne » dans l’interface');
  await go(page, '#/vault');
  assert.match(await page.locator('.ledger__row').first().innerText(), /CRÉÉ EN LIGNE/);
  await btn(page, 'NOUVEAU RIFF').first().click();
  await page.waitForSelector('input.titleinput');
  await page.fill('input.titleinput', 'CRÉÉ HORS LIGNE'); await saved(page);
  for (const hash of ['#/lab/harmonic', '#/archive/gear', '#/space/monastr', '#/data']) { await go(page, hash); assert.ok(await page.locator('#view h1').first().isVisible(), hash); }
  // polices et illustrations disponibles hors ligne
  const fonts = await page.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family); });
  assert.ok(fonts.includes('Anton') && fonts.some((f) => f.includes('Anonymous')), `polices chargées : ${fonts}`);
  await ctx.setOffline(false);
  assert.equal(await db(page, `(await db.getAll('riffs')).length`), 2);
}));

await test('Tauri : l’app tourne sous la politique de sécurité (CSP) de tauri.conf.json — aucune violation, micro et audio compris', async () => {
  const csp = JSON.parse(readFileSync(join(ROOT, 'src-tauri', 'tauri.conf.json'), 'utf8')).app.security.csp;
  assert.ok(/default-src 'self'/.test(csp));
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 880 }, permissions: ['microphone'], serviceWorkers: 'block' });
  const errors = [];
  ctx.on('page', (p) => { p.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`)); p.on('console', (m) => { if (m.type() === 'error' || /Content Security Policy|Refused to/i.test(m.text())) errors.push(`console.${m.type()}: ${m.text()}`); }); });
  await ctx.route('**/*', async (route) => { const res = await route.fetch(); await route.fulfill({ response: res, headers: { ...res.headers(), 'content-security-policy': csp } }); });
  const page = await ctx.newPage();
  try {
    await page.goto(BASE); await page.waitForSelector('#view h1');
    for (const hash of ['#/vault', '#/lab', '#/lab/analysis', '#/archive', '#/space/monastr', '#/data']) await go(page, hash);
    await newRiffViaUi(page, 'SOUS CSP');
    await btn(page, 'ENREGISTRER').click();
    await page.waitForSelector('.recbar'); await page.waitForTimeout(1800);
    await page.getByRole('button', { name: '■ ARRÊTER' }).click();
    await page.waitForSelector('.take canvas');
    await btn(page, 'ANALYSER').click();
    await page.waitForSelector('dialog.modal .kv');
    const fonts = await page.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family); });
    assert.ok(fonts.includes('Anton'), `polices chargées sous CSP : ${fonts}`);
    assert.deepEqual(errors, [], `violations / erreurs :\n${errors.join('\n')}`);
  } catch (e) { try { await page.screenshot({ path: join(ART, 'fail-csp.png') }); } catch { /* fermée */ } throw e; }
  finally { await ctx.close(); }
});

await test('stockage local : les données survivent à la fermeture complète du navigateur', async () => {
  const dir = mkdtempSync(join(TMP, 'profile-'));
  const open = () => chromium.launchPersistentContext(dir, { executablePath: CHROME, args: ARGS, viewport: { width: 1200, height: 800 }, permissions: ['microphone'] });
  let ctx = await open(); let page = await ctx.newPage();
  await page.goto(BASE); await page.waitForSelector('#view h1');
  await newRiffViaUi(page, 'SURVIVANT'); await importTake(page, WAV_A);
  const before = await page.evaluate(async () => { const db = await import('./js/lib/db.js'); const b = (await db.getAll('blobs'))[0]; return b.size; });
  await ctx.close();
  ctx = await open(); page = await ctx.newPage();
  await page.goto(BASE + '#/vault'); await page.waitForSelector('.ledger__row');
  assert.match(await page.locator('.ledger__row').first().innerText(), /SURVIVANT/);
  const after = await page.evaluate(async () => { const db = await import('./js/lib/db.js'); const b = (await db.getAll('blobs'))[0]; return b.size; });
  assert.equal(after, before);
  await ctx.close();
  rmSync(dir, { recursive: true, force: true });
});

// ---------- tests additionnels : tests/e2e/extra/*.mjs (un fichier par fonctionnalité, `export default async (H) => {…}`) ----------
{
  const { readdirSync } = await import('node:fs');
  const { pathToFileURL } = await import('node:url');
  const dir = join(ROOT, 'tests', 'e2e', 'extra');
  const H = { test, withPage, assert, db, go, saved, btn, rowsEq, until, ids, importTake, newRiffViaUi, TMP, BASE, join, readFileSync, writeFileSync, existsSync, WAV_A, WAV_B, WAV_RIFF, PHOTO, wav, sha, chromium, CHROME, ARGS };
  if (existsSync(dir)) for (const f of readdirSync(dir).filter((x) => x.endsWith('.mjs')).sort()) await (await import(pathToFileURL(join(dir, f)).href)).default(H);
}

// =====================================================================================
await browser.close();
server.close();
rmSync(TMP, { recursive: true, force: true });
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} tests E2E réussis${failed.length ? ` — ${failed.length} échec(s) (captures dans tests/e2e/artifacts/)` : ''}\n`);
process.exit(failed.length ? 1 : 0);
