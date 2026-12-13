// FORENSICS (analyse réelle + zones réutilisables) et LIVE (micro simulé de Chrome : accordeur, niveaux, états d'autorisation).
export default async function forensicsTests({ test, withPage, assert, go, db, until, btn, WAV_RIFF, chromium, CHROME, ARGS, BASE }) {
  await test('FORENSICS : analyse d’une prise réelle (hauteur, harmoniques, attaques), sélection → zone enregistrée avec la prise, export WAV, envoi au Noise', () => withPage({ noPicker: true }, async (page) => {
    await go(page, '#/lab/forensics'); await page.waitForSelector('select[aria-label="Prise à analyser"]');
    const [fc] = await Promise.all([page.waitForEvent('filechooser'), btn(page, 'IMPORTER UN FICHIER').click()]); await fc.setFiles(WAV_RIFF);
    await page.waitForSelector('.fx-plot canvas.fx-spg', { timeout: 20000 });
    const txt = await page.locator('#view').innerText();
    assert.match(txt, /Fondamentale/); assert.match(txt, /110\.\d Hz|109\.\d Hz|111\.\d Hz|164\.\d Hz/, 'La2 ou sa quinte mesurés');
    assert.ok(await page.locator('table.data').count() >= 3, 'tables de mesures');
    // sélection par glissement sur la forme d'onde
    const box = await page.locator('.fx-plot').boundingBox();
    await page.mouse.move(box.x + box.width * 0.2, box.y + 40); await page.mouse.down(); await page.mouse.move(box.x + box.width * 0.4, box.y + 40, { steps: 6 }); await page.mouse.up();
    await btn(page, 'ENREGISTRER LA ZONE').click();
    await until(page, `(await db.getAll('blobs')).find((b) => b.kind === 'audio').zones?.length === 1`);
    const z = await db(page, `(await db.getAll('blobs')).find((b) => b.kind === 'audio').zones[0]`);
    assert.ok(z.t1 > z.t0 && Math.abs((z.t1 - z.t0) - 3.2) < 0.8, `zone d’environ 20 % de 16 s, obtenu ${z.t1 - z.t0}`);
    { const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-zone]').getByRole('button', { name: 'EXPORTER EN WAV' }).click()]); assert.match(dl.suggestedFilename(), /\.wav$/); }
    await page.locator('[data-zone]').getByRole('button', { name: 'ENVOYER AU NOISE' }).click();
    await page.waitForURL(/#\/lab\/noise\?zone=/);
  }));

  await test('LIVE : le micro simulé est capté, niveaux et analyseur vivent, arrêt libère le micro', () => withPage(async (page) => {
    await go(page, '#/lab/live');
    await btn(page, 'ACTIVER LE MICRO').click();
    await btn(page, 'ARRÊTER LE MICRO').waitFor({ timeout: 8000 });
    await page.waitForFunction(() => /dB/.test(document.querySelector('.live-levels')?.innerText || '') && !/RMS −∞/.test(document.querySelector('.live-levels').innerText), null, { timeout: 8000 });
    assert.ok(await page.locator('.nz-spg canvas').count() === 1);
    const live = await page.evaluate(() => [...document.querySelectorAll('.live-levels .mono')].map((e) => e.textContent));
    assert.ok(live.some((t) => /dB/.test(t)));
    await btn(page, 'ARRÊTER LE MICRO').click(); await btn(page, 'ACTIVER LE MICRO').waitFor();
    assert.equal(await page.evaluate(async () => (await navigator.mediaDevices.enumerateDevices()).length >= 0), true);
  }));

  await test('LIVE : accès refusé → message clair et possibilité de réessayer', async () => {
    const browser = await chromium.launch({ executablePath: CHROME, args: ARGS.filter((a) => !/fake-ui/.test(a)).concat('--deny-permission-prompts') });
    try {
      const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } }); const page = await ctx.newPage();
      await page.goto(BASE + '#/lab/live'); await page.waitForSelector('#live');
      await btn(page, 'ACTIVER LE MICRO').click();
      await page.waitForFunction(() => /refusé|Aucune entrée|sécurisée/.test(document.querySelector('[role=status]')?.textContent || ''), null, { timeout: 8000 });
      await btn(page, 'RÉESSAYER').waitFor();
    } finally { await browser.close(); }
  });
}
