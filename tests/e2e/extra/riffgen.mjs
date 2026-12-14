// RIFFS (RIFF LAB) : CRÉER (style de MonastR, accordage, accord par mesure, graine, GARDER) et JOUE → TAB (décompte, prise, TAB).
export default async function riffgenTests({ test, withPage, assert, go, db, until }) {
  await test('RIFFS › CRÉER : un riff est généré, la graine le rend reproductible, GARDER CE RIFF crée un riff avec sa tablature', () => withPage(async (page) => {
    await go(page, '#/lab/riffs');
    await page.waitForSelector('pre.tabbox');
    assert.equal(await page.getByRole('tab', { name: 'CRÉER' }).getAttribute('aria-selected'), 'true');
    const a = await page.locator('pre.tabbox').innerText();
    assert.match(a, /\|/); assert.ok(a.split('\n').length >= 6);
    await page.locator('.riffgen__more summary').click(); // la graine est rangée dans AFFINER
    await page.getByLabel('Graine').fill('77'); await page.getByLabel('Graine').dispatchEvent('change');
    const b = await page.locator('pre.tabbox').innerText();
    await page.getByLabel('Graine').fill('12'); await page.getByLabel('Graine').dispatchEvent('change');
    await page.getByLabel('Graine').fill('77'); await page.getByLabel('Graine').dispatchEvent('change');
    assert.equal(await page.locator('pre.tabbox').innerText(), b, 'même graine, même riff');
    await page.getByRole('button', { name: 'GARDER CE RIFF' }).click();
    await page.waitForURL(/#\/vault\/riff\//);
    await until(page, `(await db.getAll('riffs')).some((r) => r.tabId) && (await db.getAll('tabs')).length === 1`);
    assert.equal(await db(page, `(await db.getAll('tabs'))[0].data.measures.length`), 4);
  }));

  await test('RIFFS › CRÉER : quatre styles (crust, sludge, doom, post-metal), pas de « couleur », le son de la pédale du style', () => withPage(async (page) => {
    await go(page, '#/lab/riffs'); await page.waitForSelector('pre.tabbox');
    const styles = await page.locator('.riffgen__chips--big [role=radio]').allInnerTexts();
    assert.deepEqual(styles.map((s) => s.trim()), ['CRUST', 'SLUDGE', 'DOOM', 'POST-METAL']);
    const text = await page.locator('.riffgen').innerText();
    assert.ok(!/ORIENTAL|COULEUR|DENSITÉ/.test(text), 'plus de couleurs ni de densité');
    await page.getByRole('radio', { name: 'DOOM' }).click();
    assert.equal(await page.getByRole('radio', { name: 'DOOM' }).getAttribute('aria-checked'), 'true');
    assert.match(await page.locator('.riffgen__info').first().innerText(), /BPM · Drop D · son : FUZZ WAR/);
    const options = await page.getByLabel('Accordage').locator('option').allInnerTexts();
    assert.equal(options.length, 9); assert.ok(options.includes('Drop C'));
    const bars = async () => ((await page.locator('pre.tabbox').innerText()).match(/\|/g) || []).length;
    const before = await bars();
    await page.getByRole('radio', { name: 'LONG' }).click();
    assert.ok(await bars() > before, 'LONG = plus de mesures');
    await page.getByRole('button', { name: '▶ ÉCOUTER' }).click(); await page.getByRole('button', { name: '■ STOP' }).click();
    await page.getByRole('button', { name: '▶ ÉCOUTER' }).waitFor();
  }));

  await test('RIFFS › CRÉER : un clic sur une mesure change son accord (case sur la corde grave) et la TAB suit', () => withPage(async (page) => {
    await go(page, '#/lab/riffs'); await page.waitForSelector('pre.tabbox');
    const bar = page.locator('.riffgen__bar').first();
    const label0 = await bar.innerText(), tab0 = await page.locator('pre.tabbox').innerText();
    await bar.click();
    const label1 = await page.locator('.riffgen__bar').first().innerText();
    assert.notEqual(label1, label0);
    assert.match(label1, /MESURE 1\s+CASE \d+/);
    assert.notEqual(await page.locator('pre.tabbox').innerText(), tab0);
    // l'accordage choisi est retenu pour la prochaine visite
    await page.getByLabel('Accordage').selectOption('dropC');
    await go(page, '#/lab/riffs'); await page.waitForSelector('pre.tabbox');
    assert.equal(await page.getByLabel('Accordage').inputValue(), 'dropC');
  }));

  await test('RIFFS › JOUE → TAB : décompte, prise au micro, puis une TAB (ou un message clair) ; ARRÊTER annule', () => withPage(async (page) => {
    await go(page, '#/lab/riffs');
    await page.getByRole('tab', { name: 'JOUE → TAB' }).click();
    await page.getByLabel('Tempo du métronome').fill('200'); await page.getByLabel('Tempo du métronome').dispatchEvent('change');
    await page.getByRole('radio', { name: '2', exact: true }).click();
    // ARRÊTER pendant le décompte : rien n'est écrit
    await page.getByRole('button', { name: '● JOUER' }).click();
    await page.getByRole('button', { name: '■ ARRÊTER' }).click();
    assert.match(await page.locator('.riffgen__status').innerText(), /Prise arrêtée/);
    // prise complète (micro simulé de Chrome)
    await page.getByRole('button', { name: '● JOUER' }).click();
    await page.waitForFunction(() => /DÉCOMPTE|JOUE/.test(document.querySelector('.riffgen__status')?.textContent || ''));
    await page.waitForFunction(() => /attaques écrites|Aucune note entendue/.test(document.querySelector('.riffgen__status')?.textContent || ''), null, { timeout: 20000 });
    const st = await page.locator('.riffgen__status').innerText();
    if (/attaques écrites/.test(st)) {
      await page.locator('pre.tabbox').waitFor();
      await page.getByRole('button', { name: 'GARDER' }).click();
      await page.waitForURL(/#\/vault\/riff\//);
      await until(page, `(await db.getAll('riffs')).some((r) => r.tabId && r.takes.length === 1)`);
    }
    // l'onglet choisi est retenu
    await go(page, '#/lab/riffs');
    await page.getByRole('tab', { name: 'JOUE → TAB' }).waitFor();
    assert.equal(await page.getByRole('tab', { name: 'JOUE → TAB' }).getAttribute('aria-selected'), 'true');
  }));

  await test('RIFFS : pas de débordement sur mobile, dans les deux modes', () => withPage({ viewport: { width: 412, height: 860 }, mobile: true }, async (page) => {
    await go(page, '#/lab/riffs'); await page.waitForSelector('pre.tabbox');
    assert.ok((await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1);
    await page.getByRole('tab', { name: 'JOUE → TAB' }).click();
    await page.getByRole('button', { name: '● JOUER' }).waitFor();
    assert.ok((await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1);
  }));
}
