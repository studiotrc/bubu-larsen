// TONE ARCHIVE : assistant sonore (inventaire réel) et scanner de pedalier (placement manuel assisté, aucune reconnaissance simulée).
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
export default async function archiveToolsTests({ test, withPage, assert, go, db, until, btn, TMP, join }) {
  const crc = (buf) => { let c, crcv = 0xffffffff; for (const byte of buf) { c = (crcv ^ byte) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcv = (crcv >>> 8) ^ c; } return (crcv ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const png = (w, h) => { const raw = Buffer.alloc((w * 3 + 1) * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = (x * 255 / w) | 0; raw[o + 1] = (y * 255 / h) | 0; raw[o + 2] = 90; } const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2; return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]); };
  const PNG = join(TMP, 'board.png'); writeFileSync(PNG, png(600, 300));
  const seedGear = (page) => page.evaluate(`(async () => {
    const db = await import('./js/lib/db.js'); const { emptyGear } = await import('./js/lib/models.js');
    const mk = (name, brand, category, names) => db.save('gear', emptyGear({ name, brand, category, controls: names ? names.map((n, i) => ({ id: 'c' + (i + 1), name: n, min: 0, max: 10 })) : undefined }));
    return [await mk('Big Muff', 'EHX', 'pedal', ['Volume', 'Tone', 'Sustain']), await mk('NS-2', 'Boss', 'pedal', ['Threshold', 'Decay']), await mk('Memory Man', 'EHX', 'pedal', ['Delay', 'Feedback', 'Blend']), await mk('Rockerverb', 'Orange', 'amp')].map((g) => g.id);
  })()`);

  await test('ASSISTANT SONORE : chaîne issue de l’inventaire seulement, manques signalés, enregistrement comme configuration, export texte', () => withPage({ noPicker: true }, async (page) => {
    await go(page, '#/archive/assistant'); await page.waitForSelector('.empty'); assert.match(await page.locator('#view').innerText(), /Aucun matériel/i);
    const ids = await seedGear(page); await page.reload(); await page.waitForSelector('[data-step]');
    const roles = await page.locator('[data-step]').evaluateAll((n) => n.map((x) => x.dataset.step)); assert.ok(roles.includes('fuzz') && roles.includes('gate') && roles.includes('delay') && roles.includes('amp'), roles.join());
    assert.ok(roles.indexOf('fuzz') < roles.indexOf('gate') && roles.indexOf('gate') < roles.indexOf('delay') && roles.indexOf('delay') < roles.indexOf('amp'), 'ordre du signal');
    assert.ok(await page.locator('[data-missing="dist"]').count() === 1 || (await page.locator('[data-missing]').count()) >= 1, 'manque signalé (pas de distorsion dans l’inventaire)');
    const names = await page.locator('[data-step] a.ledger__title').allInnerTexts(); assert.ok(names.every((n) => /Big Muff|NS-2|Memory Man|Rockerverb/i.test(n)), 'uniquement du matériel de l’inventaire : ' + names.join());
    const before = await page.locator('[data-step="gate"]').innerText();
    await page.selectOption('select[aria-label="Univers"]', 'crust'); await page.waitForTimeout(100); assert.notEqual(await page.locator('[data-step="gate"]').innerText(), before, 'le seuil du gate change avec l’univers');
    const [dl] = await Promise.all([page.waitForEvent('download'), btn(page, 'EXPORTER EN TEXTE').click()]); assert.match(dl.suggestedFilename(), /\.txt$/);
    await btn(page, 'ENREGISTRER COMME CONFIGURATION').click(); await page.waitForURL(/#\/archive\/config\//);
    const cfg = await until(page, `(await db.getAll('configs'))[0]`, 8000); assert.ok(cfg.chain.length >= 3 && cfg.chain.every((l) => ids.includes(l.gearId)), 'la configuration ne contient que des fiches existantes');
  }));

  await test('PEDALBOARD SCANNER : photo, repères posés à la main, liaison à l’inventaire, ordre, sauvegarde, configuration', () => withPage(async (page) => {
    await go(page, '#/archive/gear'); const [muff, gate, delay] = await seedGear(page);
    await go(page, '#/archive/boards'); await btn(page, 'SCANNER UN PEDALIER').click(); await page.waitForURL(/#\/archive\/board\//); await page.waitForSelector('.bd-stage');
    assert.match(await page.locator('#view').innerText(), /non disponible hors connexion, donc non simulée/i);
    const [fc] = await Promise.all([page.waitForEvent('filechooser'), btn(page, 'IMPORTER UNE PHOTO').click()]); await fc.setFiles(PNG);
    await page.waitForSelector('.bd-stage img');
    const box = await page.locator('.bd-stage img').boundingBox();
    const tap = async (fx, fy, gearId, label) => { await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy); await page.waitForSelector('.modal select'); if (gearId) await page.selectOption('.modal select', gearId); if (label) await page.locator('.modal input').fill(label); await page.getByRole('button', { name: 'VALIDER' }).click(); await page.waitForTimeout(150); };
    await tap(0.8, 0.5, delay); await tap(0.2, 0.5, muff); await tap(0.5, 0.5, null, 'Pédale orange inconnue');
    assert.equal(await page.locator('.bd-mark').count(), 3); assert.equal(await page.locator('[data-chain]').count(), 3);
    await btn(page, 'GAUCHE → DROITE').click(); const names = await page.locator('[data-chain] .ledger__title').allInnerTexts(); assert.match(names[0], /big muff/i); assert.match(names[1], /inconnue/i); assert.match(names[2], /memory man/i);
    assert.equal(await page.locator('[data-chain]').nth(1).getByText('NON LIÉE').count(), 1, 'pédale non reconnue = non liée, jamais devinée');
    await page.locator('[data-chain]').nth(1).getByRole('button', { name: 'CRÉER LA FICHE' }).click(); await page.waitForTimeout(300);
    assert.ok((await db(page, `(await db.getAll('gear')).some(g => g.name === 'Pédale orange inconnue')`)), 'fiche créée dans l’inventaire');
    await btn(page, 'ORDRE DU SIGNAL TYPIQUE').click(); await page.waitForTimeout(100);
    // sauvegarde et rechargement : les repères reviennent
    const rec = await until(page, `(await db.getAll('boards')).find(b => b.markers.length === 3 && b.photoId)`, 8000); assert.ok(rec.order.length === 3);
    await page.reload(); await page.waitForSelector('.bd-mark'); assert.equal(await page.locator('.bd-mark').count(), 3);
    await btn(page, 'CRÉER UNE CONFIGURATION').click(); await page.waitForURL(/#\/archive\/config\//);
    const cfg = await until(page, `(await db.getAll('configs'))[0]`, 8000); assert.equal(cfg.chain.length, 3); assert.ok(cfg.chain.every((l) => l.gearId));
    // pas de débordement mobile et suppression restaurable
    await go(page, '#/archive/boards'); await page.waitForSelector('.gearcard'); assert.equal(await page.locator('.gearcard').count(), 1);
  }));

  await test('TONE ARCHIVE : onglets ASSISTANT et PEDALIERS sans débordement à 412 px', () => withPage({ viewport: { width: 412, height: 860 }, mobile: true }, async (page) => {
    for (const t of ['assistant', 'boards']) { await go(page, `#/archive/${t}`); await page.waitForSelector('.tabs'); const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); assert.ok(over <= 1, `${t} : débordement ${over}px`); }
  }));
}
