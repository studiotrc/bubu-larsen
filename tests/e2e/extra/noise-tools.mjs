// NOISE › OUTILS : Random Pedalboard, Feedback Instrument, Audio Autopsy, Sonic Collision (moteur réel, WAV via saveFile).
export default async function noiseToolsTests({ test, withPage, assert, go, db, until, btn, WAV_RIFF, readFileSync }) {
  const stateOf = (page) => page.evaluate(() => document.querySelector('.nz').__host.state);
  const openTools = async (page, tab) => {
    await go(page, '#/lab/noise'); await page.waitForSelector('.nz-transport');
    await page.locator('#nz-tools > summary').click();
    await page.getByRole('button', { name: tab, exact: true }).click();
  };
  const levelNow = (page) => page.evaluate(() => { const a = document.querySelector('.nz').__host.analyser; if (!a) return 0; const b = new Float32Array(a.fftSize); a.getFloatTimeDomainData(b); let s = 0; for (const v of b) s += v * v; return Math.sqrt(s / b.length); });

  await test('NOISE OUTILS : PEDALBOARD — génère une chaîne vérifiée, verrous, annuler, sauvegarde comme preset', () => withPage(async (page) => {
    await openTools(page, 'PEDALBOARD');
    await page.fill('#nz-tools .nz-seed', '4321'); await btn(page, 'GÉNÉRER LE PÉDALIER').click();
    await page.waitForFunction(() => /vérifié/.test(document.querySelector('#nz-tools [role=status]')?.textContent || ''), null, { timeout: 30000 });
    const a = await stateOf(page); assert.ok(a.chain.length >= 3, 'chaîne générée'); assert.equal(await page.locator('.nz-pb__row').count(), a.chain.length);
    // verrouille la première pédale puis régénère : elle reste
    await page.locator('.nz-pb__row').first().getByRole('button', { name: /VERROU/ }).click(); const keepId = a.chain[0].id;
    await page.fill('#nz-tools .nz-seed', '999'); await btn(page, 'GÉNÉRER LE PÉDALIER').click(); await page.waitForTimeout(1500);
    const b = await stateOf(page); assert.ok(b.chain.some((f) => f.id === keepId), 'pédale verrouillée conservée');
    await btn(page, 'ANNULER / RÉTABLIR').click(); const c = await stateOf(page); assert.deepEqual(c.chain.map((f) => f.id), a.chain.map((f) => f.id), 'annuler revient au pédalier précédent');
    await btn(page, 'SAUVER LE PÉDALIER').click(); await page.locator('.modal input').fill('Mon pédalier'); await page.getByRole('button', { name: 'SAUVER', exact: true }).click();
    const p = await until(page, `(await db.getAll('presets')).find(p => p.name === 'Mon pédalier')`, 10000); assert.equal(p.state.chain.length, a.chain.length);
    // écoute réelle
    await btn(page, 'ÉCOUTER').click(); await page.waitForTimeout(2200); assert.ok((await levelNow(page)) > 0.003, 'le pédalier sonne');
  }));

  await test('NOISE OUTILS : INSTRUMENT — pads, hauteur réglée, son réel, STOP/KILL, plafond respecté', () => withPage(async (page) => {
    await openTools(page, 'INSTRUMENT');
    await page.locator('.nz-pad').nth(2).dispatchEvent('pointerdown', { bubbles: true });
    await page.waitForFunction(() => document.querySelector('.nz').__host.state.chain.some((f) => f.type === 'feedbacklab'), null, { timeout: 8000 });
    await page.waitForTimeout(1500); const st = await stateOf(page); const fb = st.chain.find((f) => f.type === 'feedbacklab');
    assert.ok(fb.params.pitch >= 40 && fb.params.pitch <= 2000 && fb.params.pitch !== 220, 'hauteur réglée par le pad : ' + fb.params.pitch);
    assert.ok((await levelNow(page)) > 0.002, 'la résonance sonne ' + JSON.stringify(await page.evaluate(() => { const h = document.querySelector('.nz').__host; return { lvl: h.viz?.chain, run: h.running, pan: h.panicked, src: h.state.sources.map((s) => s.on), fb: h.state.chain.map((f) => [f.type, f.on, f.mix]) }; })));
    for (let i = 0; i < 6; i++) { await page.locator('.nz-pad').nth(i).dispatchEvent('pointerdown', { bubbles: true }); await page.waitForTimeout(120); }
    await page.keyboard.press('3'); await page.waitForTimeout(300);
    let mx = 0; for (let i = 0; i < 10; i++) { mx = Math.max(mx, await page.evaluate(() => { const a = document.querySelector('.nz').__host.analyser, b = new Float32Array(a.fftSize); a.getFloatTimeDomainData(b); return Math.max(...b.map(Math.abs)); })); await page.waitForTimeout(80); }
    assert.ok(mx <= 1.0, 'crête ' + mx);
    await btn(page, 'KILL (vide la boucle)').click(); await page.waitForTimeout(1200); assert.ok((await levelNow(page)) < 0.01, 'KILL vide la boucle');
    assert.equal((await page.locator('.nz-play').innerText()).trim(), '■ STOP'); await page.locator('.nz-play').click(); await page.waitForTimeout(400); assert.equal(await levelNow(page), 0, '■ STOP coupe aussi l’instrument');
  }));

  await test('NOISE OUTILS : AUTOPSIE — analyse un fichier, plan justifié par les mesures, application, rendu, export WAV (saveFile)', () => withPage({ noPicker: true }, async (page) => {
    await openTools(page, 'AUTOPSIE');
    const [fc] = await Promise.all([page.waitForEvent('filechooser'), btn(page, 'IMPORTER').click()]); await fc.setFiles(WAV_RIFF);
    await btn(page, 'ANALYSER').click(); await page.waitForSelector('#nz-tools .nz-pb__row', { timeout: 40000 });
    assert.match(await page.locator('#nz-tools').innerText(), /Mesuré :/); assert.ok(await page.locator('#nz-tools .nz-pb__row .note').count() >= 1);
    await btn(page, 'APPLIQUER AU NOISE GENERATOR').click(); await page.waitForTimeout(500);
    const st = await stateOf(page); assert.ok(st.sources.some((s) => s.type === 'sample') && st.chain.length >= 1, 'source + chaîne appliquées');
    await btn(page, 'RENDRE LE RÉSULTAT').click(); await page.waitForSelector('#nz-tools audio', { timeout: 60000 });
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#nz-tools').getByRole('button', { name: 'EXPORTER EN WAV' }).click()]);
    assert.match(dl.suggestedFilename(), /\.wav$/); const path = await dl.path(); const buf = readFileSync(path); assert.equal(buf.slice(0, 4).toString(), 'RIFF'); assert.ok(buf.length > 100000);
  }));

  await test('NOISE OUTILS : COLLISION — deux sources, mode au choix, résultat écoutable et exportable', () => withPage({ noPicker: true }, async (page) => {
    await openTools(page, 'COLLISION');
    await page.selectOption('select[aria-label="Source A"]', 'gen:industrial'); await page.selectOption('select[aria-label="Source B"]', 'gen:pink');
    for (const m of ['RING', 'INTERFÉRENCE']) {
      await page.selectOption('select[aria-label="Mode de collision"]', { label: m }); await page.selectOption('select[aria-label="Durée"]', '4');
      await btn(page, 'FAIRE COLLISIONNER').click(); await page.waitForFunction((mm) => new RegExp('COLLISION ' + mm).test(document.querySelector('#nz-tools')?.innerText || ''), m, { timeout: 60000 });
    }
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#nz-tools').getByRole('button', { name: 'EXPORTER EN WAV' }).click()]);
    assert.match(dl.suggestedFilename(), /\.wav$/);
  }));

  await test('NOISE OUTILS : une zone envoyée par Forensics devient une source et présélectionne l’autopsie', () => withPage(async (page) => {
    await go(page, '#/lab/forensics'); await page.waitForSelector('select[aria-label="Prise à analyser"]');
    const [fc] = await Promise.all([page.waitForEvent('filechooser'), btn(page, 'IMPORTER UN FICHIER').click()]); await fc.setFiles(WAV_RIFF);
    await page.waitForSelector('.fx-plot canvas.fx-spg', { timeout: 20000 });
    await btn(page, 'ENVOYER TOUTE LA PRISE AU NOISE').click(); await page.waitForURL(/#\/lab\/noise\?zone=.*:all/);
    await page.waitForFunction(() => document.querySelector('.nz')?.__host?.state.sources.some((s) => s.type === 'sample'), null, { timeout: 20000 });
    assert.equal(await page.evaluate(() => document.querySelector('#nz-tools').open), true);
    assert.equal(await page.evaluate(() => document.querySelector('.nz').__host.samples.size), 1, 'échantillon en mémoire');
  }));
}
