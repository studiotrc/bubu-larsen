// SONG ARCHITECT + VERSIONS + EXPORT LOGIC : morceau assemblé depuis des riffs existants (sources intactes), versions comparables et restaurables sans perte, ZIP groupé.
export default async function songTests({ test, withPage, assert, go, db, until, btn, TMP, join, readFileSync }) {
  const seed = (page) => page.evaluate(`(async () => {
    const db = await import('./js/lib/db.js'); const { generateRiff } = await import('./js/tab/riffgen.js');
    const mk = async (title, style, seed) => { const tab = generateRiff({ style, tuning: 'dropD', bars: 2, seed, title }); const r = await db.save('riffs', { title, tuning: 'dropD', bpm: 150, tags: [], chords: '', tab: '', notes: '', takes: [], photos: [], favorite: false, keyRoot: 4, keyScale: 'minor' }); const t = await db.save('tabs', { riffId: r.id, title, data: tab }); await db.patch('riffs', r.id, { tabId: t.id }); return r.id; };
    return [await mk('RIFF UN', 'dbeat', 1), await mk('RIFF DEUX', 'doom', 2)];
  })()`);

  await test('SONG ARCHITECT : sections, riffs, répétitions, ordre ; les riffs sources ne changent pas ; écoute et export Logic (ZIP)', () => withPage({ noPicker: true }, async (page) => {
    await go(page, '#/vault'); const [a, b] = await seed(page);
    const before = await db(page, `JSON.stringify((await db.getAll('tabs')).map((t) => t.data))`);
    await go(page, '#/vault'); await page.getByRole('tab', { name: 'MORCEAUX' }).click(); await page.getByRole('button', { name: 'NOUVEAU MORCEAU' }).first().click();
    await page.waitForURL(/#\/vault\/song\//); await page.waitForSelector('.titleinput');
    await page.locator('.titleinput').fill('MON MORCEAU'); await page.getByLabel('Tempo du morceau').fill('140');
    await btn(page, '+ INTRO').click(); await btn(page, '+ REFRAIN').click();
    await page.waitForSelector('.songsec');
    const sec = (i) => page.locator('.songsec').nth(i);
    await sec(0).getByLabel('Ajouter un riff', { exact: false }).selectOption(a); await sec(0).getByRole('button', { name: '+ AJOUTER LE RIFF' }).click(); await sec(0).locator('.songitem').waitFor();
    await sec(1).getByLabel('Ajouter un riff', { exact: false }).selectOption(b); await sec(1).getByRole('button', { name: '+ AJOUTER LE RIFF' }).click(); await sec(1).locator('.songitem').waitFor();
    await sec(1).getByLabel('Répétitions de la section').fill('2'); await sec(1).getByLabel('Répétitions de la section').press('Tab');
    await until(page, `(await db.getAll('songs'))[0].sections[1].repeat === 2 && (await db.getAll('songs'))[0].sections[0].items.length === 1`);
    // 2 mesures intro + 2 × 2 mesures refrain
    await page.waitForFunction(() => document.querySelectorAll('.data tbody tr').length === 3, null, { timeout: 5000 });
    // réorganisation : le refrain passe en premier
    await sec(1).getByRole('button', { name: 'Monter la section' }).click();
    await until(page, `(await db.getAll('songs'))[0].sections[0].kind === 'chorus'`);
    assert.equal(await page.locator('.songsec').first().locator('select').first().inputValue(), 'chorus');
    // écoute : ne plante pas, aucune erreur
    await btn(page, '▶ ÉCOUTER LE MORCEAU').click(); await btn(page, '■ STOP').click();
    // export Logic : ZIP téléchargé avec MIDI, guide, sections
    const [dl] = await Promise.all([page.waitForEvent('download'), btn(page, 'EXPORT LOGIC PRO (ZIP)').click()]);
    const p = join(TMP, `song-${Date.now()}.zip`); await dl.saveAs(p);
    const zip = readFileSync(p); const txt = zip.toString('latin1');
    for (const n of ['MORCEAU.mid', 'LOGIC-LISEZMOI.txt', 'MORCEAU-guide.wav', 'sections/01-refrain.mid', 'riffs/riff-un.mid']) assert.ok(txt.includes(n), `${n} dans le ZIP`);
    assert.equal(await db(page, `JSON.stringify((await db.getAll('tabs')).map((t) => t.data))`), before, 'tablatures sources intactes');
  }));

  await test('VERSIONS : enregistrer, modifier, comparer (mesures modifiées), restaurer sans perte', () => withPage(async (page) => {
    await go(page, '#/vault'); const [a] = await seed(page);
    await go(page, `#/vault/riff/${a}`); await page.waitForSelector('.titleinput');
    await page.locator('details.drawer > summary', { hasText: 'VERSIONS' }).click();
    await page.getByLabel('Nom de la version').fill('AVANT'); await btn(page, 'ENREGISTRER UNE VERSION').click();
    await page.waitForSelector('.ver');
    // modification de la tablature (via la base) + titre, puis rechargement de la fiche
    await page.evaluate(`(async () => { const db = await import('./js/lib/db.js'); const r = (await db.getAll('riffs'))[0]; const t = await db.get('tabs', r.tabId); const d = JSON.parse(JSON.stringify(t.data)); const bt = d.measures[1].beats.find((x) => x.notes.length); bt.notes[0].f += 3; await db.patch('tabs', t.id, { data: d }); await db.patch('riffs', r.id, { title: 'RIFF MODIFIÉ', bpm: 99 }); })()`);
    await go(page, '#/vault'); await go(page, `#/vault/riff/${a}`); await page.waitForSelector('.titleinput');
    await page.locator('details.drawer > summary', { hasText: 'VERSIONS' }).click();
    await page.getByRole('button', { name: 'COMPARER AVEC L’ACTUEL' }).click();
    // le comparatif peut se redessiner une fois (A/B recalculés) : on attend l'état stable plutôt qu'un instantané
    await page.waitForFunction(() => document.querySelectorAll('.diffbars .dbar--changed').length >= 1, null, { timeout: 8000 });
    assert.match(await page.locator('.drawer table.data').first().innerText(), /RIFF MODIFIÉ/);
    // restauration : l'état modifié est conservé comme nouvelle version
    await page.getByRole('button', { name: 'RESTAURER', exact: true }).first().click();
    await page.locator('dialog.modal').getByRole('button', { name: 'RESTAURER' }).click();
    await until(page, `(await db.getAll('riffs'))[0].title === 'RIFF UN' && (await db.getAll('riffs'))[0].bpm === 150`);
    const vs = await db(page, `(await db.getAll('riffs'))[0].versions.map((v) => v.label)`);
    assert.equal(vs.length, 2); assert.ok(vs.some((l) => /Avant restauration/.test(l)), 'état avant restauration conservé');
    const back = await db(page, `(await db.getAll('tabs'))[0].data.measures[1].beats.find((x) => x.notes.length).notes[0].f`);
    const orig = await db(page, `(await db.getAll('riffs'))[0].versions.find((v) => v.label === 'AVANT').state.tabData.measures[1].beats.find((x) => x.notes.length).notes[0].f`);
    assert.equal(back, orig);
  }));

  await test('RIFF : tiroir ACTIONS (exports MIDI/TAB/pack, ajout à un morceau)', () => withPage({ noPicker: true }, async (page) => {
    await go(page, '#/vault'); const [a] = await seed(page);
    await go(page, `#/vault/riff/${a}`); await page.waitForSelector('.titleinput');
    await page.locator('details#actions > summary').click();
    for (const [label, ext] of [['MIDI', '.mid'], ['TAB TEXTE', '.txt'], ['PACK COMPLET (ZIP)', '.zip']]) {
      const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#actions').getByRole('button', { name: label, exact: true }).click()]);
      assert.ok(dl.suggestedFilename().endsWith(ext), `${label} → ${dl.suggestedFilename()}`);
    }
    await btn(page, 'AJOUTER À UN MORCEAU').click();
    await page.locator('dialog.modal').getByRole('button', { name: 'AJOUTER' }).click();
    await until(page, `(await db.getAll('songs')).length === 1 && (await db.getAll('songs'))[0].sections[0].items[0].riffId === '${a}'`);
  }));
}
