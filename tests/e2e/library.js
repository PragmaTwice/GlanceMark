import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { checkOrganizing } from './organize.js';
import { checkBulkActions } from './bulk-actions.js';

async function until(check, message) {
  const deadline = Date.now() + 10000;
  do {
    if (await check()) return;
    await delay(60);
  } while (Date.now() < deadline);
  throw new Error(message);
}

async function checkScrolling(page) {
  await page.evaluate(async () => {
    const folder = await chrome.bookmarks.create({ title: 'Scroll shelf' });
    await Promise.all(
      Array.from({ length: 121 }, (_, i) =>
        chrome.bookmarks.create({
          parentId: folder.id,
          title: (i % 2 === 0 ? 'Even' : 'Odd') + ' entry ' + i,
          url: 'https://scroll.example.test/' + i,
        }),
      ),
    );
  });
  const shelf = page.locator('.folder-button').filter({ hasText: 'Scroll shelf' });
  await shelf.filter({ hasText: '121' }).click();
  const cards = page.locator('#results .card');
  assert.equal(await cards.count(), 48);
  const first = await cards.first().elementHandle();
  async function scrollFor(count) {
    const position = await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight);
      return window.scrollY;
    });
    await page.waitForFunction(
      (n) => document.querySelectorAll('#results .card').length === n,
      count,
    );
    assert.ok(Math.abs((await page.evaluate(() => window.scrollY)) - position) <= 1);
  }
  await scrollFor(96);
  await scrollFor(121);
  assert.ok(
    await first.evaluate((el) => el === document.querySelector('#results').firstElementChild),
  );
  const links = await cards
    .locator('.card-link')
    .evaluateAll((elements) => elements.map((el) => el.href));
  assert.equal(new Set(links).size, 121);
  assert.equal(await page.locator('#progress').isHidden(), true);
  await first.dispose();

  await page.locator('#search').fill('Even entry');
  await page.locator('#list').click();
  assert.equal(await cards.count(), 48);
  await scrollFor(61);
  assert.equal(await cards.filter({ hasText: 'Even entry' }).count(), 61);
  await page
    .getByRole('button', { name: /Screenshots/ })
    .first()
    .click();
  assert.equal(await cards.count(), 0);
  assert.equal(await page.locator('#progress').isHidden(), true);
  console.log(
    'PASS automatic scrolling in grid and filtered list, stable cards and scroll position',
  );
}

async function main() {
  const extension = path.resolve(import.meta.dirname, '../../src');
  const pixels = fs.readFileSync(path.join(extension, 'assets/icon-128.png'));
  const server = http.createServer((req, res) => {
    if (req.url === '/poster.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(pixels);
      return;
    }
    const differentHost = req.url === '/external-image';
    const poster = differentHost
      ? 'http://localhost:' + server.address().port + '/poster.png'
      : '/poster.png';
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      '<!doctype html><title>Test landscape</title><meta property="og:image" content="' +
        poster +
        '"><h1>Local fixture</h1>',
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  // Native permission prompts are outside the page DOM. Pregrant only the loopback fixture.
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'glancemark-e2e-'));
  fs.cpSync(extension, fixture, { recursive: true });
  const manifestPath = path.join(fixture, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.host_permissions.push('http://127.0.0.1/*');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  let ctx;
  try {
    ctx = await chromium.launchPersistentContext('', {
      channel: process.env.CHROME_BIN ? undefined : 'chrome',
      executablePath: process.env.CHROME_BIN || undefined,
      headless: true,
      ignoreDefaultArgs: ['--disable-extensions'],
      args: ['--enable-unsafe-extension-debugging', '--disable-sync'],
      viewport: { width: 1360, height: 900 },
    });
    const cdp = await ctx.browser().newBrowserCDPSession();
    const { id } = await cdp.send('Extensions.loadUnpacked', { path: fixture });
    const page = ctx.pages()[0];
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('chrome://bookmarks/');
    await page.locator('#results[aria-busy="false"]').waitFor();
    assert.equal(await page.locator('#heading').innerText(), 'All bookmarks');
    const folderId = await page.evaluate(
      async () => (await chrome.bookmarks.create({ title: 'Field notes' })).id,
    );
    const book = await page.evaluate(
      async ({ folderId, origin }) =>
        chrome.bookmarks.create({
          parentId: folderId,
          title: 'Coastal atlas',
          url: origin + '/atlas',
        }),
      { folderId, origin },
    );
    assert.equal(
      await page.evaluate(() => chrome.permissions.contains({ origins: ['http://localhost/*'] })),
      false,
    );
    await page.locator('.card .cover img').first().waitFor({ timeout: 15000 });
    async function cache(bookmarkId) {
      return page.evaluate(async (id) => {
        const db = await import(chrome.runtime.getURL('shared/cache.js'));
        const rec = await db.getCover(id);
        return rec && { kind: rec.kind, url: rec.url, size: rec.blob?.size };
      }, bookmarkId);
    }
    let rec = await cache(book.id);
    assert.equal(rec.kind, 'page');
    assert.ok(rec.size > 0);
    const cross = await page.evaluate(
      async (origin) =>
        chrome.bookmarks.create({ title: 'Separate image host', url: origin + '/external-image' }),
      origin,
    );
    const externalCard = page.locator('.card').filter({ hasText: 'Separate image host' });
    await externalCard.getByRole('button', { name: 'Get cover' }).waitFor();
    assert.match(await externalCard.locator('.cover-action').getAttribute('title'), /localhost/);
    console.log('PASS Open Graph parsing, image compression and separate image-host access gate');

    await page.locator('#search').fill('Coastal');
    assert.equal(await page.locator('.card').count(), 1);
    await page.locator('#list').click();
    assert.equal(await page.locator('#results').getAttribute('class'), 'results list');
    await page.locator('#clear-search').click();
    await page.locator('#grid').click();
    await page.locator('.card').filter({ hasText: 'Coastal atlas' }).locator('.options').click();
    await page.getByRole('button', { name: 'Edit bookmark', exact: true }).click();
    await page.locator('#name').fill('Coastal atlas revised');
    const otherParent = await page.evaluate(async (bookmark) => {
      const root = (await chrome.bookmarks.getTree())[0];
      return root.children.find((node) => !node.unmodifiable && node.id !== bookmark.parentId).id;
    }, book);
    await page.locator('#parent').selectOption(otherParent);
    await page.locator('#submit').click();
    await page.locator('#editor').waitFor({ state: 'hidden' });
    assert.equal(
      await page.evaluate(async (id) => (await chrome.bookmarks.get(id))[0].parentId, book.id),
      otherParent,
    );
    assert.deepEqual(await cache(book.id), rec);
    console.log('PASS title search, display modes, native edit and move preserve the thumbnail');

    const source = await ctx.newPage();
    await source.goto(book.url);
    await source.bringToFront();
    const { targetInfos: tabs } = await cdp.send('Target.getTargets', {
      filter: [{ type: 'tab' }],
    });
    const targetInfo = tabs.find((target) => target.url === book.url);
    assert.ok(targetInfo, 'Fixture tab is available for toolbar invocation');
    await cdp.send('Extensions.triggerAction', { id, targetId: targetInfo.targetId });
    // Popup windows share the extension origin. Inspect the real toolbar action from the library.
    await page.waitForFunction(
      () => {
        const popup = chrome.extension.getViews({ type: 'popup' })[0];
        return popup?.document.getElementById('page-block')?.hidden === false;
      },
      null,
      { timeout: 8000, polling: 100 },
    );
    await page.evaluate(() =>
      chrome.extension.getViews({ type: 'popup' })[0].document.getElementById('capture').click(),
    );
    await page.waitForFunction(
      () => {
        const msg = chrome.extension
          .getViews({ type: 'popup' })[0]
          ?.document.getElementById('pop-message');
        return msg?.textContent === 'Screenshot saved' || msg?.classList.contains('error');
      },
      null,
      { timeout: 10000, polling: 100 },
    );
    assert.equal(
      await page.evaluate(
        () =>
          chrome.extension.getViews({ type: 'popup' })[0].document.getElementById('pop-message')
            .textContent,
      ),
      'Screenshot saved',
    );
    assert.equal((await cache(book.id)).kind, 'capture');
    await page.bringToFront();
    await page
      .getByRole('button', { name: /Screenshots/ })
      .first()
      .click();
    await page.locator('.card').filter({ hasText: 'Coastal atlas revised' }).waitFor();
    await page.evaluate(async (book) => {
      const db = await import(chrome.runtime.getURL('shared/cache.js'));
      await db.writeCover({ id: book.id, url: book.url, kind: 'failed', until: Date.now() + 1000 });
    }, book);
    assert.equal((await cache(book.id)).kind, 'capture');
    console.log(
      'PASS real toolbar action, visible-tab screenshot, screenshot shelf and manual cover priority',
    );

    await page.evaluate(
      async ({ book, origin }) => chrome.bookmarks.update(book.id, { url: origin + '/changed' }),
      { book, origin },
    );
    await until(async () => {
      const row = await cache(book.id);
      return row?.url.endsWith('/changed') && row.kind === 'page';
    }, 'Changed bookmark did not get a new cover');
    await page
      .getByRole('button', { name: /All bookmarks/ })
      .first()
      .click();
    await page
      .locator('.card')
      .filter({ hasText: 'Coastal atlas revised' })
      .locator('.options')
      .click();
    await page.getByRole('button', { name: 'Delete bookmark', exact: true }).click();
    await page.locator('#confirm-action').click();
    await until(async () => !(await cache(book.id)), 'Deleted bookmark retained its cover');
    await page.evaluate((id) => chrome.bookmarks.remove(id), cross.id);
    await page.locator('#add').click();
    await page.locator('#name').fill('From the library');
    await page.locator('#address').fill(origin + '/new');
    await page.locator('#submit').click();
    await page.locator('.card').filter({ hasText: 'From the library' }).waitFor();
    await page.locator('#new-folder').click();
    await page.locator('#name').fill('Reading shelf');
    await page.locator('#submit').click();
    await page.locator('.folder-title').filter({ hasText: 'Reading shelf' }).waitFor();
    // Intercept only a synthetic video ID. The suite stays independent of YouTube availability.
    const thumbnails = [];
    await ctx.route('https://i.ytimg.com/vi/Fixture0001/**', (route) => {
      const high = route.request().url().endsWith('/maxresdefault.jpg');
      thumbnails.push(high ? 'high' : 'medium');
      return route.fulfill({
        status: high ? 404 : 200,
        contentType: 'image/png',
        body: high ? '' : pixels,
      });
    });
    const clip = await page.evaluate(() =>
      chrome.bookmarks.create({ title: 'Video fixture', url: 'https://youtu.be/Fixture0001?t=8' }),
    );
    await until(
      async () => (await cache(clip.id))?.kind === 'video',
      'Video fallback did not return a thumbnail',
    );
    assert.deepEqual(thumbnails, ['high', 'medium']);
    await page.getByRole('button', { name: 'Videos', exact: true }).click();
    assert.equal(await page.locator('.card').count(), 1);
    await page.reload();
    await page.locator('.card .cover img').first().waitFor();
    if (process.env.GLANCEMARK_SCREENSHOT)
      await page.screenshot({ path: process.env.GLANCEMARK_SCREENSHOT });
    console.log('PASS YouTube thumbnail fallback, video filter and cached covers after reload');
    await checkScrolling(page);
    await checkOrganizing(page, until);
    await checkBulkActions(page, origin, until);
    assert.deepEqual(errors, []);
    console.log('PASS URL invalidation, deletion cleanup, native folder and bookmark creation');
  } finally {
    try {
      if (ctx) await ctx.close();
    } finally {
      server.closeAllConnections();
      server.close();
      fs.rmSync(fixture, { recursive: true, force: true });
    }
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
