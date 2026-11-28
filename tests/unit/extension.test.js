import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

const src = path.resolve(import.meta.dirname, '../../src');
const read = (file) => readFile(path.join(src, file), 'utf8');
const manifest = JSON.parse(await read('manifest.json'));
const english = JSON.parse(await read('_locales/en/messages.json'));

test('every declared Chrome entry and icon exists in the unpacked extension', async () => {
  for (const file of [
    manifest.background.service_worker,
    manifest.action.default_popup,
    manifest.chrome_url_overrides.bookmarks,
    ...Object.values(manifest.icons),
  ]) {
    assert.ok((await readFile(path.join(src, file))).length > 0, file);
  }
  assert.equal(manifest.default_locale, 'en');
  for (const item of [manifest.name, manifest.description])
    assert.ok(english[item.match(/^__MSG_(.+)__$/)[1]]?.message);
});

test('static UI strings and substitutions have English translations', async () => {
  for (const relative of await readdir(src, { recursive: true })) {
    if (!/\.(html|js)$/.test(relative)) continue;
    const source = await read(relative);
    const keys = [
      ...source.matchAll(/data-(?:i18n|label|placeholder)="([^"]+)"/g),
      ...source.matchAll(/\bt\('([\w]+)'\s*[,)]/g),
    ];
    for (const [, key] of keys)
      assert.ok(english[key]?.message, relative + ' uses missing key ' + key);
  }
  for (const [key, entry] of Object.entries(english)) {
    for (const [, value] of entry.message.matchAll(/\$(\w+)\$/g))
      assert.ok(entry.placeholders[value], key);
  }
});
