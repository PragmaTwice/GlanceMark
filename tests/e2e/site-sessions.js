import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';

export async function checkSiteSessions(ctx, page, until, png) {
  const requests = [];
  let blocked = false,
    finishPage;
  const imageServer = http.createServer((req, res) => {
    requests.push({ path: 'external', signedIn: !!req.headers.cookie });
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
    res.end(png);
  });
  const server = http.createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.url === '/login') {
      res.setHeader('Set-Cookie', 'fixtureSession=yes; Path=/; HttpOnly; SameSite=Lax');
      res.end('Signed in');
      return;
    }
    const signedIn = (req.headers.cookie || '').includes('fixtureSession=yes');
    requests.push({ path: req.url, signedIn });
    if (!signedIn || blocked) {
      res.writeHead(403);
      res.end();
    } else if (req.url === '/slow') {
      finishPage = () => {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<meta property="og:image" content="/image-after-optout">');
      };
    } else if (req.url === '/image') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(png);
    } else {
      // Cookies are shared between these ports. A different origin must still be anonymous.
      const image =
        req.url === '/two' ? 'http://127.0.0.1:' + imageServer.address().port : '/image';
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<meta property="og:image" content="' + image + '">');
    }
  });
  const start = async (s) => {
    s.listen(0, '127.0.0.1');
    await once(s, 'listening');
  };
  await Promise.all([start(server), start(imageServer)]);
  const origin = 'http://127.0.0.1:' + server.address().port;
  const session = () =>
    page.evaluate(
      (origin) => chrome.runtime.sendMessage({ type: 'getSiteSession', origin }),
      origin,
    );
  const add = (path) =>
    page.evaluate((url) => chrome.bookmarks.create({ title: url, url }), origin + path);
  const kind = (book) =>
    page.evaluate(async (id) => {
      const { getCover } = await import(chrome.runtime.getURL('shared/cache.js'));
      return (await getCover(id))?.kind;
    }, book.id);
  const settings = async (book) => {
    await page.locator('#search').fill(book.url);
    await page.locator('.card').filter({ hasText: book.url }).locator('.options').click();
    await page.getByRole('button', { name: 'Site cover settings', exact: true }).click();
    await page.locator('#site-settings[open] #use-session:enabled').waitFor();
  };
  const login = await ctx.newPage();
  try {
    await login.goto(origin + '/login');
    await page.bringToFront();
    await page
      .getByRole('button', { name: /All bookmarks/ })
      .first()
      .click();
    const first = await add('/one');
    const second = await add('/two');
    await until(
      async () => (await kind(first)) === 'failed' && (await kind(second)) === 'failed',
      'Default cover lookup used the existing session',
    );
    assert.ok(requests.every((r) => !r.signedIn));
    await settings(first);
    assert.equal(await page.locator('#use-session').isChecked(), false);
    await page.locator('#use-session').check();
    await page.locator('#site-save').click();
    await until(
      async () => (await kind(second)) === 'page',
      'Filtered-out old bookmark was not backfilled',
    );
    await until(async () => (await session()).phase === 'idle', 'Backfill did not finish');
    assert.equal(await kind(first), 'page');
    assert.ok(requests.some((r) => r.path === '/image' && r.signedIn));
    assert.ok(requests.some((r) => r.path === 'external' && !r.signedIn));
    assert.ok(requests.filter((r) => r.path === 'external').every((r) => !r.signedIn));
    await page.reload();
    await settings(first);
    assert.equal(await page.locator('#use-session').isChecked(), true);
    await page.locator('#site-settings .close-dialog').first().click();
    blocked = true;
    const third = await add('/three');
    await until(
      async () => (await session()).phase === 'paused',
      'Site did not pause on denied access',
    );
    const fourth = await add('/four');
    assert.equal(
      (
        await page.evaluate(
          (book) => chrome.runtime.sendMessage({ type: 'getCover', id: book.id, url: book.url }),
          fourth,
        )
      ).status,
      'paused',
    );
    assert.equal(requests.filter((r) => r.path === '/four').length, 0);
    blocked = false;
    await login.bringToFront();
    await page.bringToFront();
    await until(
      async () => (await kind(third)) === 'page' && (await kind(fourth)) === 'page',
      'Returning to the library did not resume the paused site',
    );
    await add('/slow');
    await until(() => !!finishPage, 'Expected an in-flight session request');
    await settings(first);
    await page.locator('#use-session').uncheck();
    await page.locator('#site-save').click();
    await page.locator('#site-settings').waitFor({ state: 'hidden' });
    finishPage();
    const fifth = await add('/five');
    await until(
      async () => (await kind(fifth)) === 'failed',
      'Disabling the session did not restore anonymous requests',
    );
    assert.ok(requests.filter((r) => r.path === '/five').every((r) => !r.signedIn));
    assert.equal(await kind(first), 'page');
    assert.equal(
      requests.some((r) => r.path === '/image-after-optout'),
      false,
    );

    const ungranted = await page.evaluate(() =>
      chrome.bookmarks.create({ title: 'New site choice', url: 'https://new-site.invalid/book' }),
    );
    await page.locator('#search').fill(ungranted.title);
    await page.getByRole('button', { name: 'Get cover', exact: true }).click();
    assert.equal(await page.locator('#site-origin').innerText(), 'https://new-site.invalid');
    assert.equal(await page.locator('#use-session').isChecked(), false);
    await page.locator('#site-settings').getByRole('button', { name: 'Cancel' }).click();
    assert.equal(
      await page.evaluate(() =>
        chrome.permissions.contains({ origins: ['https://new-site.invalid/*'] }),
      ),
      false,
    );
    console.log(
      'PASS per-site session choice, existing grants, filtered backfill, cookie isolation, pausing, resuming and opting out',
    );
  } finally {
    await login.close();
    for (const s of [server, imageServer]) {
      s.closeAllConnections();
      s.close();
    }
  }
}
