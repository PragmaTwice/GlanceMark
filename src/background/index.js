import { schedule, prefetch } from './auto-covers.js';
import { capture } from './capture.js';
import { notify } from './images.js';
import { discardCover, discardTree } from '../shared/cache.js';
import { webUrl } from '../shared/model.js';
import { forgetRevokedSessions, getSession, setSession } from './site-sessions.js';
import { resumeSite, startFill, wakeSessions } from './backfill.js';

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  let task;
  if (message.type === 'getCover') task = schedule(message.id, message.url, !!message.retry);
  else if (message.type === 'wakeSessions') task = wakeSessions(true).then(() => ({}));
  else if (['getSiteSession', 'setSiteSession', 'resumeSite'].includes(message.type)) {
    const origin = webUrl(message.origin)?.origin;
    if (!origin || origin !== message.origin) return;
    if (message.type === 'getSiteSession')
      task = getSession(origin).then((session) => ({
        enabled: !!session,
        phase: session?.phase,
        retryAt: session?.retryAt,
      }));
    else if (message.type === 'resumeSite')
      task = resumeSite(origin).then((session) => ({
        retryAt: session?.retryAt,
      }));
    else
      task = setSession(origin, message.enabled === true).then((session) => {
        startFill(session);
        return {};
      });
  } else if (message.type === 'capture') task = capture(message);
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

chrome.runtime.onStartup.addListener(() => wakeSessions(false).catch(console.error));
chrome.permissions.onRemoved.addListener(() => forgetRevokedSessions().catch(console.error));

chrome.bookmarks.onCreated.addListener((_id, node) => prefetch(node).catch(() => {}));
chrome.bookmarks.onChanged.addListener((id, changes) => {
  if (!changes.url) return;
  discardCover(id, (record) => record.url !== changes.url)
    .then(() => prefetch({ id, url: changes.url }))
    .catch(() => {});
});
chrome.bookmarks.onRemoved.addListener((_id, info) => {
  discardTree(info.node).catch(() => {});
});
