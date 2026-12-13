import test from 'node:test';
import assert from 'node:assert/strict';
import { zipStore, unzip, crc32 } from '../../app/js/lib/zip.js';
import { deflateRawSync } from 'node:zlib';

test('CRC32 : valeur de référence', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('ZIP : aller-retour texte, binaire et noms accentués', async () => {
  const bin = Uint8Array.from({ length: 5000 }, (_, i) => (i * 31) & 255);
  const zip = await zipStore([
    { name: 'manifest.json', data: '{"ok":true}' },
    { name: 'blobs/prise-éphémère.webm', data: new Blob([bin]) },
    { name: 'vide.txt', data: '' },
  ]);
  const files = await unzip(zip);
  assert.deepEqual(files.map((f) => f.name), ['manifest.json', 'blobs/prise-éphémère.webm', 'vide.txt']);
  assert.equal(new TextDecoder().decode(files[0].bytes), '{"ok":true}');
  assert.deepEqual([...files[1].bytes], [...bin]);
  assert.equal(files[2].bytes.length, 0);
});

test('ZIP : une archive endommagée est refusée (CRC)', async () => {
  const zip = await zipStore([{ name: 'a.txt', data: 'bonjour le monde' }]);
  const bytes = new Uint8Array(await zip.arrayBuffer());
  bytes[30 + 5 + 3] ^= 0xff; // corrompt un octet de données
  await assert.rejects(() => unzip(bytes), /Somme de contrôle|endommagée/);
});

test('ZIP : fichier quelconque refusé proprement', async () => {
  await assert.rejects(() => unzip(new Blob(['ceci n’est pas un zip'])), /ZIP valide/);
});

test('ZIP : lit aussi une archive compressée en deflate (produite par un autre outil)', async () => {
  const raw = Buffer.from('x'.repeat(2000) + ' souterrain');
  const comp = deflateRawSync(raw);
  const name = Buffer.from('c.txt');
  const crc = crc32(new Uint8Array(raw));
  const lh = Buffer.alloc(30);
  lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 6); lh.writeUInt16LE(8, 8);
  lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(name.length, 26);
  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(8, 10);
  cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(comp.length, 20); cd.writeUInt32LE(raw.length, 24); cd.writeUInt16LE(name.length, 28); cd.writeUInt32LE(0, 42);
  const local = Buffer.concat([lh, name, comp]);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + name.length, 12); end.writeUInt32LE(local.length, 16);
  const zip = Buffer.concat([local, cd, name, end]);
  const files = await unzip(new Uint8Array(zip));
  assert.equal(new TextDecoder().decode(files[0].bytes), raw.toString());
});
