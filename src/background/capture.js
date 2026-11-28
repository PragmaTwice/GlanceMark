import { webUrl } from '../shared/model.js';
import { failure, notify, saveForCurrent, thumbnail } from './images.js';

async function checkTab(message) {
  const [tab] = await chrome.tabs.query({ active: true, windowId: message.windowId });
  if (
    tab?.id !== message.tabId ||
    tab.url !== message.url ||
    !webUrl(tab.url) ||
    (tab.pendingUrl && tab.pendingUrl !== tab.url)
  )
    throw failure('tabChanged');
  return tab;
}

export async function capture(message) {
  const tab = await checkTab(message);
  let data;
  try {
    data = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 88 });
  } catch {
    throw failure('captureFailed');
  }
  await checkTab(message);
  const blob = await thumbnail(await (await fetch(data)).blob());
  let id = message.bookmarkId;
  if (!id) {
    const matches = await chrome.bookmarks.search({ url: tab.url });
    const match = matches.find((node) => node.parentId === message.parentId);
    id =
      match?.id ||
      (
        await chrome.bookmarks.create({
          parentId: message.parentId,
          title: tab.title || tab.url,
          url: tab.url,
        })
      ).id;
  }
  await saveForCurrent({ id, url: tab.url, blob, kind: 'capture' });
  notify(id);
  return { status: 'ready' };
}
