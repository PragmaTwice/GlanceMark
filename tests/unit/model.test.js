import test from 'node:test';
import assert from 'node:assert/strict';
import {
  webUrl,
  siteName,
  originPattern,
  youtubeId,
  isVideo,
  indexTree,
  defaultFolder,
} from '../../src/shared/model.js';

test('preview URLs and Chrome host permission patterns', () => {
  assert.equal(
    webUrl('../image.png', 'https://example.org/posts/page').href,
    'https://example.org/image.png',
  );
  assert.equal(webUrl('javascript:alert(1)'), null);
  assert.equal(webUrl('https://name:secret@example.org'), null);
  assert.equal(originPattern('http://localhost:8001/page'), 'http://localhost/*');
  assert.equal(siteName('https://www.example.org/path'), 'example.org');
});

test('YouTube formats resolve to an exact video ID on known hosts', () => {
  const id = 'jNQXAC9IVRw';
  for (const url of [
    'https://youtu.be/' + id + '?t=2',
    'https://www.youtube.com/watch?v=' + id,
    'https://m.youtube.com/shorts/' + id,
    'https://www.youtube-nocookie.com/embed/' + id,
    'https://youtube.com/live/' + id,
  ])
    assert.equal(youtubeId(url), id);
  for (const url of [
    'https://youtube.com.example.org/watch?v=' + id,
    'https://youtu.be/short',
    'https://youtube.com/playlist?list=' + id,
  ])
    assert.equal(youtubeId(url), null);
});

test('video filter recognizes video pages without classifying entire platforms as video', () => {
  assert.equal(isVideo('https://www.bilibili.com/video/BV1234567890'), true);
  assert.equal(isVideo('https://www.bilibili.com/read/cv42'), false);
  assert.equal(isVideo('https://player.vimeo.com/video/123456'), true);
  assert.equal(isVideo('https://example.org/clip.mp4?q=1'), true);
});

test('nested and managed folders keep native IDs, ancestry and recursive counts', () => {
  const tree = indexTree({
    id: '0',
    children: [
      {
        id: '31',
        folderType: 'other',
        children: [{ id: 'f', title: 'Art', children: [{ id: 'b', url: 'https://example.org' }] }],
      },
      { id: 'm', unmodifiable: 'managed', children: [{ id: 'p', url: 'https://example.com' }] },
    ],
  });
  assert.deepEqual(tree.byId.get('b').ancestors, ['31', 'f']);
  assert.equal(tree.byId.get('31').count, 1);
  assert.equal(tree.byId.get('p').managed, true);
  assert.equal(defaultFolder(tree.folders), '31');
});
