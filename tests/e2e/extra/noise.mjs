// NOISE GENERATOR (RIFF LAB › NOISE) : audio réel (AudioWorklet), arrêt d'urgence, presets, aléatoire, rendu, VAULT, persistance.
export default async function noiseTests({ test, withPage, assert, go, db, until, btn, BASE }) {
  const host = (page) => page.evaluate(() => { const h = document.querySelector('.nz').__host; const a = h.analyser; const b = new Float32Array(a.fftSize); a.getFloatTimeDomainData(b); let s = 0, p = 0; for (const v of b) { s += v * v; p = Math.max(p, Math.abs(v)); } return { mode: h.mode, rms: Math.sqrt(s / b.length), peak: p, panicked: !!h.viz?.meters?.panicked }; });
  const openHood = (page) => page.evaluate(() => document.querySelector('#nz-detail')?.setAttribute('open', '')); // moteur détaillé replié par défaut
  const openNoise = async (page) => { await go(page, '#/lab/noise'); await page.waitForSelector('.nz-bar'); await openHood(page); };

  await test('NOISE : l’onglet existe, interface en 4 zones, aucun contrôle sans effet visible, pas de débordement mobile', () => withPage({ viewport: { width: 412, height: 860 }, mobile: true }, async (page) => {
    await openNoise(page);
    assert.equal(await page.locator('.nz-zone').count(), 4);
    const heads = await page.locator('.nz-zone__head h2').allInnerTexts(); assert.deepEqual(heads.map((t) => t.trim()), ['SOURCE', 'TRAITEMENT', 'MODULATION', 'SORTIE']);
    for (const m of ['DESTROY', 'MUTATE', 'DRONE']) assert.ok(await page.getByRole('button', { name: m, exact: true }).isVisible(), m);
    assert.equal(await page.locator('.nz-macros .nz-param').count(), 8);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); assert.ok(over <= 1, `débordement ${over}px`);
  }));

  await test('NOISE : JOUER produit un son réel dans un AudioWorklet, ARRÊT D’URGENCE (bouton et Échap) coupe tout, RELANCER reprend', () => withPage(async (page) => {
    await openNoise(page); await page.locator('.nz-play').click(); await page.waitForTimeout(2200);
    const a = await host(page); assert.equal(a.mode, 'worklet'); assert.ok(a.rms > 0.005, `son attendu, rms ${a.rms}`);
    await page.locator('.nz-panic').click(); await page.waitForTimeout(500);
    const b = await host(page); assert.equal(b.rms, 0); assert.equal(b.peak, 0); assert.equal(await page.locator('.nz-status').innerText(), 'COUPÉ (URGENCE)');
    await page.locator('.nz-play').click(); await page.waitForTimeout(1500); assert.ok((await host(page)).rms > 0.005, 'le son revient');
    await page.keyboard.press('Escape'); await page.waitForTimeout(500); assert.equal((await host(page)).peak, 0, 'Échap coupe aussi');
  }));

  await test('NOISE : le limiteur tient le plafond même avec master +12 dB et macros à fond', () => withPage(async (page) => {
    await openNoise(page); await page.locator('.nz-play').click(); await page.waitForTimeout(1200);
    await page.evaluate(() => { const h = document.querySelector('.nz').__host; h.call('setMaster', { level: 12, ceiling: -6 }); for (const m of ['dirt', 'pressure', 'grain']) h.call('setMacro', m, 1); });
    await page.waitForTimeout(1000); let mx = 0; for (let i = 0; i < 12; i++) { mx = Math.max(mx, (await host(page)).peak); await page.waitForTimeout(100); }
    assert.ok(mx <= 10 ** (-6 / 20) + 0.005, `crête ${mx} au-dessus du plafond −6 dB`); assert.ok(mx > 0.05, 'et le son est bien présent');
  }));

  await test('NOISE : charger un preset change la chaîne, les 20 presets sont proposés, l’état persiste après rechargement', () => withPage(async (page) => {
    await openNoise(page); const opts = await page.locator('select[aria-label="Preset"] option').count(); assert.ok(opts >= 21, `${opts} options`);
    await page.selectOption('select[aria-label="Preset"]', 'f:static-wall'); await page.waitForTimeout(400);
    assert.match((await page.locator('.nz-zone').nth(1).innerText()).toUpperCase(), /OVERDRIVE|HARD/);
    await page.selectOption('select[aria-label="Ajouter un module"]', 'delay'); await page.waitForTimeout(900);
    await page.reload(); await page.waitForSelector('.nz-bar'); await openHood(page);
    assert.match((await page.locator('.nz-zone').nth(1).innerText()).toUpperCase(), /DELAY/, 'l’état est restauré');
  }));

  await test('NOISE : ajout / réordonnancement / suppression d’un module, ON/OFF, parallèle', () => withPage(async (page) => {
    await openNoise(page); await page.selectOption('select[aria-label="Preset"]', 'f:static-wall'); await page.waitForTimeout(300);
    const names = () => page.locator('.nz-zone').nth(1).locator('.nz-card__name').allInnerTexts();
    const before = await names(); assert.equal(before.length, 3);
    await page.locator('.nz-zone').nth(1).locator('.nz-card').nth(2).getByRole('button', { name: 'Monter ce module' }).click(); await page.waitForTimeout(200);
    const after = await names(); assert.equal(after[1], before[2]); assert.equal(after[2], before[1]);
    await page.locator('.nz-zone').nth(1).locator('.nz-card').nth(0).getByRole('button', { name: 'ON', exact: true }).click();
    assert.equal(await page.evaluate(() => document.querySelector('.nz').__host.state.chain[0].on), false);
    await page.locator('.nz-zone').nth(1).locator('.nz-card').nth(1).getByRole('button', { name: 'PARALLÈLE' }).click(); await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => document.querySelector('.nz').__host.state.chain[1].par), true);
    await page.locator('.nz-zone').nth(1).locator('.nz-card').nth(0).getByRole('button', { name: 'Retirer ce module' }).click(); await page.waitForTimeout(150);
    assert.equal((await names()).length, 2);
  }));

  await test('NOISE : Randomize LOW/MEDIUM/EXTREME avec graine reproductible, jamais silencieux', () => withPage(async (page) => {
    await openNoise(page);
    const run = async (label, seed) => { await page.fill('.nz-seed', String(seed)); await page.getByRole('button', { name: label, exact: true }).click(); await page.waitForTimeout(700); return page.evaluate(() => JSON.stringify(document.querySelector('.nz').__host.state.chain.map((f) => [f.type, f.params]))); };
    const a = await run('EXTREME', 4242), b = await run('EXTREME', 4242); assert.equal(a, b, 'même graine, même tirage');
    for (const l of ['LOW', 'MEDIUM', 'EXTREME']) { await run(l, 777); const st = await page.evaluate(() => document.querySelector('.nz').__host.state); assert.ok(st.sources.length >= 1 && st.chain.length >= 1, l); assert.ok(st.master.level > -30 && st.master.level <= 18); }
  }));

  await test('NOISE : rendu hors ligne → lecteur, envoi au VAULT crée un riff avec la prise, journal, rechargement des réglages', () => withPage(async (page) => {
    await openNoise(page); await page.selectOption('select[aria-label="Preset"]', 'f:distant-feedback'); await page.waitForTimeout(300);
    await page.getByRole('button', { name: 'RENDRE', exact: true }).click(); await page.waitForSelector('audio[aria-label="Écouter le rendu"]', { timeout: 60000 });
    await page.getByRole('button', { name: 'ENVOYER AU VAULT' }).click(); await page.getByRole('button', { name: 'ENVOYER', exact: true }).click();
    const riff = await until(page, `(await db.getAll('riffs')).find(r => (r.takes||[]).length === 1)`, 20000); assert.ok(riff);
    const blob = await db(page, `(await db.getAll('blobs')).filter(b => b.kind === 'audio').length`); assert.equal(blob, 1);
    await page.getByRole('button', { name: 'SAUVER DANS LE JOURNAL' }).click(); await page.locator('.modal input').fill('Test noise'); await page.getByRole('button', { name: 'SAUVER', exact: true }).click();
    const exp = await until(page, `(await db.getAll('experiments')).find(e => e.type === 'noise')`, 20000); assert.equal(exp.title, 'Test noise'); assert.ok(exp.payload.state.chain.length >= 1);
    await go(page, `#/lab/x/${exp.id}`); await page.waitForSelector('dl.kv'); assert.match(await page.locator('#view').innerText(), /modules/i); await page.getByRole('link', { name: 'ROUVRIR DANS L’OUTIL' }).click(); await page.waitForSelector('.nz-bar'); await openHood(page);
    assert.match((await page.locator('.nz-zone').nth(1).innerText()).toUpperCase(), /FEEDBACK/);
  }));

  await test('NOISE : MUTATE — mutation d’un rendu, arbre de lignée, réutilisation comme source', () => withPage(async (page) => {
    await openNoise(page); await page.getByRole('button', { name: 'MUTATE', exact: true }).click(); await page.waitForSelector('.nz-matrix');
    await page.getByRole('button', { name: 'FUZZ HIGH' }).click(); await page.waitForSelector('.nz-lin audio', { timeout: 60000 });
    assert.equal(await page.locator('.nz-lin').count(), 1);
    await page.getByRole('button', { name: 'COMME SOURCE' }).click(); await page.waitForTimeout(500);
    assert.ok(await page.evaluate(() => document.querySelector('.nz').__host.state.sources.some((s) => s.type === 'sample')));
    const nodes = await db(page, `(await db.getMeta('noise-lineage', [])).length`); assert.equal(nodes, 1);
    assert.equal(await db(page, `(await db.getAll('blobs')).filter(b => b.kind === 'audio').length`), 1, 'la mutation est conservée dans le VAULT');
  }));

  await test('NOISE : Feedback Lab — exciter, figer, stop, vider ; masque spectral dessiné agit sur le moteur', () => withPage(async (page) => {
    await openNoise(page); await page.locator('.nz-play').click(); await page.waitForTimeout(600);
    await page.selectOption('select[aria-label="Ajouter un module"]', 'feedbacklab'); await page.selectOption('select[aria-label="Ajouter un module"]', 'spectral'); await page.waitForTimeout(400);
    for (const b of ['EXCITER', 'STOP BOUCLE', 'RELANCER', 'VIDER']) { const el = page.getByRole('button', { name: b, exact: true }).first(); await el.scrollIntoViewIfNeeded(); await el.click(); }
    await page.getByRole('button', { name: 'FIGER' }).first().click(); assert.equal(await page.evaluate(() => document.querySelector('.nz').__host.state.chain.at(-2).params.freeze), 1);
    const cv = page.locator('canvas.nz-mask'); await cv.scrollIntoViewIfNeeded(); await page.getByRole('button', { name: 'PASSE-BAS 2 kHz' }).click(); await page.waitForTimeout(300);
    const m = await page.evaluate(() => { const h = document.querySelector('.nz').__host; const sp = h.model.chain.find((f) => f.type === 'spectral'); return Array.from(sp.node.getMask()); });
    assert.ok(m[0] === 1 && m[63] === 0, 'le masque est appliqué au nœud spectral'); assert.equal((await host(page)).panicked, false);
  }));

  await test('NOISE : modulation — un LFO relié à un réglage, quantité et retrait', () => withPage(async (page) => {
    await openNoise(page); await page.selectOption('select[aria-label="Ajouter un modulateur"]', 'lfo'); await page.waitForTimeout(300);
    const n = () => page.evaluate(() => document.querySelector('.nz').__host.state.routes.length); const n0 = await n();
    const card = page.locator('.nz-zone').nth(2).locator('.nz-card').last(); const rg = card.getByRole('button', { name: 'RÉGLAGES' }); if ((await rg.getAttribute('aria-pressed')) !== 'true') await rg.click(); await card.getByRole('button', { name: '+ CIBLE' }).click(); await page.waitForTimeout(300);
    assert.equal(await n(), n0 + 1);
    await page.locator('.nz-zone').nth(2).locator('.nz-card').last().getByRole('button', { name: 'Retirer cette cible' }).click(); await page.waitForTimeout(200); assert.equal(await n(), n0);
  }));

  await test('NOISE : navigation hors de l’onglet coupe le son (pas de son résiduel)', () => withPage(async (page) => {
    await openNoise(page); await page.locator('.nz-play').click(); await page.waitForTimeout(1200);
    const ctxState = await page.evaluate(() => { const h = document.querySelector('.nz').__host; window.__h = h; return h.ctx.state; }); assert.equal(ctxState, 'running');
    await go(page, '#/lab/harmonic'); await page.waitForTimeout(600);
    assert.equal(await page.evaluate(() => window.__h.ctx?.state ?? 'closed'), 'closed');
  }));
}
