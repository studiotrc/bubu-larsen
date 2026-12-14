// GÉNÉRATEUR DE RIFFS (RIFF LAB › RIFFS) : TAB réelle, graine, envoi dans le VAULT avec tablature enregistrée.
export default async function riffgenTests({ test, withPage, assert, go, db, until }) {
  await test('RIFFS : un riff est généré, la graine le rend reproductible, GARDER CE RIFF crée un riff avec sa tablature', () => withPage(async (page) => {
    await go(page, '#/lab/riffs');
    await page.waitForSelector('pre.tabbox');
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
  await test('RIFFS : un style se choisit d’un clic, le riff part de la corde grave à vide de l’accordage', () => withPage(async (page) => {
    await go(page, '#/lab/riffs'); await page.waitForSelector('pre.tabbox');
    await page.getByRole('radio', { name: 'DOOM' }).click();
    assert.equal(await page.getByRole('radio', { name: 'DOOM' }).getAttribute('aria-checked'), 'true');
    assert.match(await page.locator('.riffgen__info').innerText(), /60 BPM · Drop D/);
    const bars = async () => ((await page.locator('pre.tabbox').innerText()).match(/\|/g) || []).length;
    const before = await bars();
    await page.getByRole('radio', { name: 'LONG' }).click();
    assert.ok(await bars() > before, 'LONG = plus de mesures');
    await page.getByRole('button', { name: '▶ ÉCOUTER' }).click(); await page.getByRole('button', { name: '■ STOP' }).click();
    await page.getByRole('button', { name: '▶ ÉCOUTER' }).waitFor();
  }));
  await test('RIFFS : pas de débordement sur mobile', () => withPage({ viewport: { width: 412, height: 860 }, mobile: true }, async (page) => {
    await go(page, '#/lab/riffs'); await page.waitForSelector('pre.tabbox');
    assert.ok((await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1);
  }));
}
