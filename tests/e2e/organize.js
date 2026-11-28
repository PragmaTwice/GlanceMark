import assert from 'node:assert/strict';

export async function checkOrganizing(page, until) {
  const { source, nested, archive, ids } = await page.evaluate(async () => {
    const create = (spec) => chrome.bookmarks.create(spec).then((node) => node.id);
    const source = await create({ title: 'Organizing shelf' });
    const archive = await create({ title: 'Organizing archive' });
    const ids = {};
    const add = async (name) => {
      ids[name] = await create({
        parentId: source,
        title: name,
        url: 'https://organize.example.test/' + name,
      });
    };
    await add('A');
    const nested = await create({ parentId: source, title: 'Nested shelf' });
    for (const name of ['B', 'C', 'D', 'E']) await add(name);
    return { source, nested, archive, ids };
  });
  const card = (name) => page.locator(`.card[data-bookmark-id="${ids[name]}"]`);
  const folder = (id) => page.locator(`.folder-row[data-folder-id="${id}"]`);
  async function order(parentId, expected) {
    await until(
      async () => {
        const actual = await page.evaluate(
          async (id) => (await chrome.bookmarks.getChildren(id)).map((node) => node.id),
          parentId,
        );
        return expected.join(',') === actual.join(',');
      },
      'Unexpected native order in folder ' + parentId + ', expected ' + expected.join(','),
    );
    await page.locator('#results[aria-busy="false"]').waitFor();
  }
  async function dragNextTo(from, to, after, list = false) {
    const rect = await card(to).boundingBox();
    await card(from).dragTo(card(to), {
      sourcePosition: { x: 35, y: 25 },
      targetPosition: {
        x: Math.round(rect.width * (list ? 0.4 : after ? 0.8 : 0.2)),
        y: Math.round(rect.height * (list ? (after ? 0.8 : 0.2) : 0.5)),
      },
    });
  }
  await folder(source).filter({ hasText: '5' }).locator('.folder-button').click();
  await page.locator('#grid').click();
  await page.locator('#sort').selectOption('az');
  await dragNextTo('D', 'B', false);
  await order(source, [ids.A, nested, ids.D, ids.B, ids.C, ids.E]);
  await page.waitForFunction(() => document.querySelector('#sort').value === 'manual');
  assert.deepEqual(await page.locator('.card h2').allTextContents(), ['A', 'D', 'B', 'C', 'E']);

  // The selected group follows display order, including when chosen in reverse.
  await card('B').locator('input').check();
  await card('A')
    .locator('.card-link')
    .click({ modifiers: ['Control'] });
  await dragNextTo('B', 'E', true);
  await order(source, [nested, ids.D, ids.C, ids.E, ids.A, ids.B]);
  await page.locator('#selection-bar').waitFor({ state: 'hidden' });
  await page.locator('#list').click();
  await dragNextTo('B', 'E', false, true);
  await order(source, [nested, ids.D, ids.C, ids.B, ids.E, ids.A]);

  await card('C').locator('input').check();
  await card('E')
    .locator('.card-link')
    .click({ modifiers: ['Shift'] });
  assert.equal(await page.locator('.card.selected').count(), 3);
  const origin = await card('B').boundingBox();
  await page.mouse.move(origin.x + 35, origin.y + 25);
  await page.mouse.down();
  await page.mouse.move(origin.x + 55, origin.y + 25, { steps: 4 });
  const parentRow = await folder(source).boundingBox();
  await page.mouse.move(parentRow.x + 50, parentRow.y + 12, { steps: 8 });
  await folder(nested).waitFor({ timeout: 5000 });
  const childRow = await folder(nested).boundingBox();
  await page.mouse.move(childRow.x + 50, childRow.y + 12, { steps: 4 });
  await page.mouse.up();
  await order(nested, [ids.C, ids.B, ids.E]);
  await order(source, [nested, ids.D, ids.A]);
  await page.locator('#selection-bar').waitFor({ state: 'hidden' });

  // This view contains descendants. Mixed-parent selections can move together to a folder.
  await card('D').locator('input').check();
  await card('C').locator('input').check();
  await dragNextTo('D', 'A', true, true);
  await order(source, [nested, ids.D, ids.A]);
  await order(nested, [ids.C, ids.B, ids.E]);
  await card('D').dragTo(folder(archive), { sourcePosition: { x: 35, y: 25 } });
  await order(archive, [ids.C, ids.D]);
  await page.locator('#selection-bar').waitFor({ state: 'hidden' });

  await card('B').locator('input').check();
  await page.locator('#choose-destination').click();
  await page.locator('#move-folder').selectOption(archive);
  await page.locator('#move-form button[type="submit"]').click();
  await order(archive, [ids.C, ids.D, ids.B]);
  await page.reload();
  await folder(archive).locator('.folder-button').click();
  assert.equal(await page.locator('#sort').inputValue(), 'manual');
  assert.deepEqual(await page.locator('.card h2').allTextContents(), ['C', 'D', 'B']);
  console.log(
    'PASS native drag reordering, multi-select folder drops, range selection and persistence',
  );
}
