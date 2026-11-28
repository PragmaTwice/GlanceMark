import { schedule, prefetch } from './auto-covers.js';
import { capture } from './capture.js';
import { notify } from './images.js';
import { discardCover, discardTree } from '../shared/cache.js';

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  let task;
  if (message.type === 'getCover') task = schedule(message.id, message.url, !!message.retry);
  else if (message.type === 'capture') task = capture(message);
  else if (message.type === 'resetCover')
    task = (async () => {
      await discardCover(message.id, (record) => record.url === message.url);
      notify(message.id);
      return { status: 'reset' };
    })();
  else return;
  task.then(reply, (error) => reply({ error: error.key || 'error' }));
  return true;
});

chrome.bookmarks.onCreated.addListener((_id, node) => prefetch(node));
chrome.bookmarks.onChanged.addListener((id, changes) => {
  if (!changes.url) return;
  discardCover(id, (record) => record.url !== changes.url)
    .then(() => prefetch({ id, url: changes.url }))
    .catch(() => {});
});
chrome.bookmarks.onRemoved.addListener((_id, info) => {
  discardTree(info.node).catch(() => {});
});
