import assert from 'node:assert/strict';

export async function checkScrolling(page) {
  const { folder, ids } = await page.evaluate(async () => {
    const { id: folder } = await chrome.bookmarks.create({ title: 'Scroll shelf' });
    const nodes = await Promise.all(
      Array.from({ length: 1201 }, (_, i) =>
        chrome.bookmarks.create({
          parentId: folder,
          title:
            'Shelf ' +
            String(i).padStart(4, '0') +
            (i % 3 ? '' : ' — a long title that wraps onto a second line on small screens'),
          url: 'https://scroll.example.test/' + i + (i < 1000 ? '?compact-set' : ''),
        }),
      ),
    );
    const db = await import(chrome.runtime.getURL('shared/cache.js'));
    const blob = await (await fetch(chrome.runtime.getURL('assets/icon-128.png'))).blob();
    await db.writeCover({ id: nodes[0].id, url: nodes[0].url, kind: 'page', blob });
    return { folder, ids: nodes.map((n) => n.id) };
  });
  const card = (index) => page.locator(`#results .card[data-bookmark-id="${ids[index]}"]`);
  const allCards = page.locator('#results .card');
  const depth = () => page.evaluate(() => document.documentElement.scrollHeight);
  const top = () => page.evaluate(() => window.scrollTo(0, 0));
  const bottom = () =>
    page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  async function atEnd(index) {
    await bottom();
    await card(index).locator('.select-bookmark').waitFor({ state: 'attached' });
    const box = await card(index).boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= (await page.evaluate(() => innerHeight)) + 1);
  }
  await page
    .locator(`[data-folder-id="${folder}"]`)
    .filter({ hasText: '1201' })
    .locator('.folder-button')
    .click();
  await page.locator('#sort').selectOption('az');
  await page.locator('#grid').click();
  await card(0).locator('.cover img').waitFor();
  const initialDepth = await depth();
  assert.ok(initialDepth > 15000);
  assert.ok((await allCards.count()) < 100);
  assert.equal(await card(1200).count(), 0);
  const firstBlob = await card(0).locator('img').getAttribute('src');

  // Observe UI cache lookups. Bookmark-created background prefetches run in another context.
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.get;
    window.coverReads = new Set();
    IDBObjectStore.prototype.get = function (key) {
      if (this.name === 'covers') window.coverReads.add(key);
      return original.call(this, key);
    };
    window.restoreReads = () => {
      IDBObjectStore.prototype.get = original;
    };
  });
  try {
    await card(0).locator('input').check();
    await page.locator('#clear-selection').focus(); // Release card focus without clearing the selection.
    await atEnd(1200);
    assert.equal(await depth(), initialDepth);
    assert.equal(await card(0).count(), 0);
    assert.ok((await allCards.count()) < 100);
    assert.equal(await page.evaluate((id) => window.coverReads.has(id), ids[600]), false);
    assert.equal(
      await page.evaluate(
        (url) =>
          fetch(url).then(
            () => true,
            () => false,
          ),
        firstBlob,
      ),
      false,
    );
    await card(1200)
      .locator('.card-link')
      .click({ modifiers: ['Shift'] });
    assert.match(await page.locator('#selected-count').innerText(), /1201 selected/);
    await page.locator('#clear-selection').click();

    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight / 2));
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('.card h2')).some((el) =>
        /^Shelf 06/.test(el.textContent),
      ),
    );
    assert.ok((await allCards.count()) < 100);
    await page.setViewportSize({ width: 680, height: 780 });
    await atEnd(1200);
    await page.locator('#list').click();
    const listDepth = await depth();
    await atEnd(1200);
    assert.equal(await depth(), listDepth);
    assert.ok((await allCards.count()) < 40);

    await page.locator('#search').fill('?compact-set');
    await top();
    assert.equal(await allCards.count(), 1000);
    assert.match(await card(999).locator('h2').textContent(), /Shelf 0999/);
    assert.equal(await card(999).locator('.card-actions').count(), 0);
    assert.equal(await page.evaluate((id) => window.coverReads.has(id), ids[999]), false);
    const compactDepth = await depth();
    await atEnd(999);
    assert.equal(await depth(), compactDepth);
    await page.waitForFunction((id) => window.coverReads.has(id), ids[999]);
    await page.locator('#search').fill('no matching fixture');
    assert.equal(await allCards.count(), 0);
    assert.equal(await page.locator('.empty').count(), 1);

    await page.locator('#search').fill('');
    await top();
    await card(0).locator('.options').waitFor();
    const source = await card(0).boundingBox();
    await page.mouse.move(source.x + 32, source.y + 20);
    await page.mouse.down();
    await page.mouse.move(source.x + 58, source.y + 20, { steps: 5 });
    await page.waitForFunction(() => document.body.classList.contains('dragging-bookmarks'));
    await atEnd(1200);
    assert.equal(await card(0).count(), 1, 'Keep the native drag source mounted across a jump');
    const destination = await card(1200).boundingBox();
    await page.mouse.move(destination.x + 50, destination.y + destination.height * 0.75, {
      steps: 5,
    });
    await page.mouse.up();
    await page.waitForFunction(
      () =>
        document.querySelector('#sort').value === 'manual' &&
        document.querySelector('#results').getAttribute('aria-busy') === 'false',
    );
    const [moved, anchor] = await page.evaluate(
      async (ids) => Promise.all(ids.map(async (id) => (await chrome.bookmarks.get(id))[0])),
      [ids[0], ids[1200]],
    );
    assert.equal(moved.index, anchor.index + 1);
  } finally {
    await page.evaluate(() => window.restoreReads());
    await page.setViewportSize({ width: 1360, height: 900 });
  }
  await page
    .getByRole('button', { name: /Screenshots/ })
    .first()
    .click();
  console.log(
    'PASS whole-folder scroll range, bounded virtual rows, eager small shells, lazy covers and cross-window selection',
  );
}
