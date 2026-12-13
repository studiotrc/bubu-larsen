// GÉNÉRATEUR DE RIFFS (RIFF LAB › RIFFS) : TAB réelle, graine, envoi dans le VAULT avec tablature enregistrée.
export default async function riffgenTests({ test, withPage, assert, go, db, until }) {
  await test('RIFFS : un riff est généré, la graine le rend reproductible, ENVOYER AU VAULT crée un riff avec sa tablature', () => withPage(async (page) => {
    await go(page, '#/lab/riffs');
    await page.waitForSelector('pre.tabbox');
    const a = await page.locator('pre.tabbox').innerText();
    assert.match(a, /\|/); assert.ok(a.split('\n').length >= 6);
    await page.getByLabel('Graine').fill('77'); await page.getByLabel('Graine').dispatchEvent('change');
    const b = await page.locator('pre.tabbox').innerText();
    await page.getByLabel('Graine').fill('12'); await page.getByLabel('Graine').dispatchEvent('change');
    await page.getByLabel('Graine').fill('77'); await page.getByLabel('Graine').dispatchEvent('change');
    assert.equal(await page.locator('pre.tabbox').innerText(), b, 'même graine, même riff');
    await page.getByRole('button', { name: 'ENVOYER AU VAULT' }).click();
    await page.waitForURL(/#\/vault\/riff\//);
    await until(page, `(await db.getAll('riffs')).some((r) => r.tabId) && (await db.getAll('tabs')).length === 1`);
    assert.equal(await db(page, `(await db.getAll('tabs'))[0].data.measures.length`), 4);
  }));
  await test('RIFFS : pas de débordement sur mobile', () => withPage({ viewport: { width: 412, height: 860 }, mobile: true }, async (page) => {
    await go(page, '#/lab/riffs'); await page.waitForSelector('pre.tabbox');
    assert.ok((await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1);
  }));
}
