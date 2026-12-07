// QR codes for pairing: a code drawn by web/qr.mjs reads back exactly with
// the reader web/scan.mjs uses, at the length a real invite link has.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {test} from 'node:test';

const website = join(resolve(process.env.AIR_HOCKEY_PRODUCT), 'share', 'air-hockey', 'web');
const load = name => import(pathToFileURL(join(website, name)));
const [{qrImage, qrModules}, {readQr}, {encodeDescription}] = await Promise.all(['qr.mjs', 'scan.mjs', 'codes.mjs'].map(load));
const fixtures = JSON.parse(await readFile(new URL('fixtures/descriptions.json', import.meta.url), 'utf8'));

// RGBA pixels of a QR code, `scale` pixels per module, with a quiet zone.
function pixels(modules, scale) {
  const size = (modules.length + 8) * scale, data = new Uint8ClampedArray(size * size * 4).fill(255);
  modules.forEach((row, y) => row.forEach((dark, x) => {
    if (!dark) return;
    for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
      const at = (((y + 4) * scale + dy) * size + (x + 4) * scale + dx) * 4;
      data[at] = data[at + 1] = data[at + 2] = 0;
    }
  }));
  return {data, size};
}

test('an invite link drawn as a QR code reads back exactly', async () => {
  const link = 'https://pmarreck.github.io/air_hockey/#o=' + encodeDescription(fixtures['firefox-164-windows-offer']);
  const modules = qrModules(link);
  assert.ok(modules.length <= 65, 'a small code: ' + modules.length + ' modules across');
  const {data, size} = pixels(modules, 4);
  assert.equal(await readQr(data, size, size), link);
  assert.match(qrImage(link), /^data:image\/svg\+xml,/);
});

test('a picture with no QR code reads as nothing', async () => {
  const size = 120, data = new Uint8ClampedArray(size * size * 4).fill(200);
  assert.equal(await readQr(data, size, size), null);
});
