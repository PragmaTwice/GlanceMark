import test from 'node:test';
import assert from 'node:assert/strict';
import { moveBookmarks } from '../../src/shared/move-bookmarks.js';

function fixture() {
  const nodes = new Map([
    ['f', { id: 'f', parentId: 'root' }],
    ...['a', 'b', 'anchor', 'c'].map((id, index) => [
      id,
      { id, index, parentId: 'f', url: 'https://example.test/' + id },
    ]),
  ]);
  const calls = [];
  const api = {
    async get(ids) {
      return [ids].flat().map((id) => {
        if (!nodes.has(id)) throw new Error('Bookmark removed');
        return { ...nodes.get(id) };
      });
    },
    async move(id, placement) {
      calls.push({ id, ...placement });
    },
  };
  return { api, nodes, calls };
}

test('a card drop cannot pull a bookmark from another folder', async () => {
  const { api, nodes, calls } = fixture();
  nodes.get('b').parentId = 'elsewhere';
  assert.deepEqual(await moveBookmarks(['a', 'b'], { parentId: 'f', anchorId: 'anchor' }, api), {
    ok: false,
    completed: 0,
  });
  assert.deepEqual(calls, []);
});

test('managed destinations reject the entire batch before the first write', async () => {
  const { api, nodes, calls } = fixture();
  nodes.get('f').unmodifiable = 'managed';
  assert.deepEqual(await moveBookmarks(['a', 'b'], { parentId: 'f' }, api), {
    ok: false,
    completed: 0,
  });
  assert.deepEqual(calls, []);
});

for (const change of ['removed', 'moved to another folder']) {
  test(
    'a bookmark ' + change + ' mid-reorder stops later moves and reports partial completion',
    async () => {
      const { api, nodes, calls } = fixture();
      const move = api.move;
      api.move = async (id, placement) => {
        await move(id, placement);
        if (change === 'removed') nodes.delete('b');
        else nodes.get('b').parentId = 'elsewhere';
      };
      assert.deepEqual(
        await moveBookmarks(
          ['a', 'b', 'c'],
          { parentId: 'f', anchorId: 'anchor', after: true },
          api,
        ),
        { ok: false, completed: 1 },
      );
      assert.deepEqual(calls, [{ id: 'a', parentId: 'f', index: 3 }]);
    },
  );
}
