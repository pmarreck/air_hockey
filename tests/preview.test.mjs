// The link preview: apps that show a pasted link read the page's Open Graph
// and Twitter card tags, and show the card they name (scripts/record-preview.mjs).
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {test} from 'node:test';
import {website} from './site.mjs';

const PAGES = 'https://pmarreck.github.io/air_hockey/';
const html = await readFile(join(website, 'index.html'), 'utf8');
const head = html.slice(0, html.indexOf('</head>'));
const meta = new Map([...head.matchAll(/<meta (?:name|property)="([^"]+)" content="([^"]+)"/g)].map(m => [m[1], m[2]]));

// A JPEG's size, from its first start-of-frame marker.
function jpegSize(bytes) {
  for (let at = 2; at < bytes.length;) {
    const marker = bytes.readUInt16BE(at), length = bytes.readUInt16BE(at + 2);
    if (marker >= 0xffc0 && marker <= 0xffcf && ![0xffc4, 0xffc8, 0xffcc].includes(marker))
      return [bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)];
    at += 2 + length;
  }
  return null;
}

test('a pasted link shows the game\'s title, description and card', () => {
  assert.equal(meta.get('og:url'), PAGES);
  assert.equal(meta.get('og:type'), 'website');
  for (const key of ['og:title', 'og:description', 'og:image:alt']) assert.ok(meta.get(key), key);
  assert.equal(meta.get('og:description'), meta.get('description'));
  assert.equal(meta.get('twitter:card'), 'summary_large_image');
  assert.equal(meta.get('twitter:image'), meta.get('og:image'));
  assert.ok(meta.get('og:image').startsWith(PAGES), 'the card is on the site: ' + meta.get('og:image'));
});

test('the card is a complete 1200 by 630 JPEG in the site', async () => {
  const card = await readFile(join(website, meta.get('og:image').slice(PAGES.length)));
  assert.equal(meta.get('og:image:type'), 'image/jpeg');
  assert.equal(card.readUInt16BE(0), 0xffd8, 'a JPEG');
  assert.equal(card.readUInt16BE(card.length - 2), 0xffd9, 'complete');
  assert.deepEqual(jpegSize(card), [1200, 630]);
  assert.deepEqual([meta.get('og:image:width'), meta.get('og:image:height')], ['1200', '630']);
});
