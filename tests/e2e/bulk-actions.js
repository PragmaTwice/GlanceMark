import assert from 'node:assert/strict';

export async function checkBulkActions(page, origin, until) {
  const { folder, ids, internal } = await page.evaluate(async (origin) => {
    const { id: folder } = await chrome.bookmarks.create({ title: 'Batch actions' });
    const ids = [];
    for (let i = 0; i < 16; i++) {
      const bookmark = await chrome.bookmarks.create({
        parentId: folder,
        title: 'Entry ' + String(i).padStart(2, '0'),
        url: origin + '/batch/' + (i === 2 ? 0 : i),
      });
      ids.push(bookmark.id);
    }
    const { id: internal } = await chrome.bookmarks.create({
      parentId: folder,
      title: 'Version',
      url: 'chrome://version/',
    });
    return { folder, ids, internal };
  }, origin);
  const card = (id) => page.locator(`.card[data-bookmark-id="${id}"]`);
  async function checkCard(id) {
    await card(id).scrollIntoViewIfNeeded();
    await card(id).getByRole('checkbox').check();
  }
  const activeTab = () =>
    page.evaluate(
      async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id,
    );
  const contents = () =>
    page.evaluate(
      async (folder) => (await chrome.bookmarks.getChildren(folder)).map((n) => n.id),
      folder,
    );
  await page
    .locator(`[data-folder-id="${folder}"]`)
    .filter({ hasText: '17' })
    .locator('.folder-button')
    .click();
  await page.locator('#sort').selectOption('az');
  const originalTab = await activeTab();
  const context = page.context();
  const originalPages = new Set(context.pages());

  await checkCard(ids[0]);
  await card(ids[15])
    .locator('.card-link')
    .click({ modifiers: ['Shift'] });
  await page.locator('#open-selection').click();
  assert.match(await page.locator('#confirm-message').innerText(), /16 background tabs/);
  await page.locator('#confirm .close-dialog').click();
  assert.equal(context.pages().length, originalPages.size);
  await page.locator('#clear-selection').click();

  for (const id of [ids[0], ids[1], internal]) await checkCard(id);
  await page.locator('#open-selection').click();
  await until(() => {
    const newUrls = context
      .pages()
      .filter((p) => !originalPages.has(p))
      .map((p) => p.url());
    return newUrls.includes(origin + '/batch/0') && newUrls.includes(origin + '/batch/1');
  }, 'Selected pages did not open');
  await page.locator('#results[aria-busy="false"]').waitFor();
  assert.equal(context.pages().length, originalPages.size + 2);
  assert.equal(await activeTab(), originalTab);
  assert.equal(await page.locator('.card.selected').count(), 3);

  await page.locator('#delete-selection').click();
  assert.match(await page.locator('#confirm-message').innerText(), /3 bookmarks from Chrome/);
  await page.locator('#confirm .close-dialog').click();
  assert.equal((await contents()).length, 17);
  const cacheKind = (id) =>
    page.evaluate(
      async (id) =>
        (await (await import(chrome.runtime.getURL('shared/cache.js'))).getCover(id))?.kind,
      id,
    );
  await until(
    async () => (await cacheKind(ids[0])) === 'page',
    'Expected cached cover for selected bookmark',
  );
  await page.locator('#delete-selection').click();
  await page.locator('#confirm-action').click();
  await page.locator('#confirm').waitFor({ state: 'hidden' });
  assert.deepEqual(await contents(), ids.slice(2));
  await until(async () => (await cacheKind(ids[0])) === undefined, 'Deleted cover remained cached');
  assert.equal(await page.locator('#selection-bar').isHidden(), true);

  // Native edits while the confirmation is open must not retarget the delete operation.
  await checkCard(ids[2]);
  await checkCard(ids[3]);
  await page.locator('#delete-selection').click();
  await page.evaluate((id) => chrome.bookmarks.remove(id), ids[2]);
  await page.locator('#confirm-action').click();
  await page.locator('#confirm').waitFor({ state: 'hidden' });
  assert.deepEqual(await contents(), ids.slice(4));
  assert.match(await page.locator('#toast').innerText(), /Deleted 1 of 2/);
  console.log(
    'PASS background tab batches, confirmation cancellation, exact-ID deletion and cover cleanup',
  );
}
