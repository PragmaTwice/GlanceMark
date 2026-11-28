import { indexTree, originPattern, webUrl, youtubeId } from '../shared/model.js';
import { schedule } from './auto-covers.js';
import { allSessions, changeSession } from './site-sessions.js';

const active = new Set();

async function fill(session) {
  const { origin, run, probe } = session;
  const tree = (await chrome.bookmarks.getTree())[0];
  const items = indexTree(tree).items.filter(
    (item) => webUrl(item.url)?.origin === origin && !youtubeId(item.url),
  );
  const first = items.findIndex((item) => item.id === probe);
  if (first > 0) items.unshift(...items.splice(first, 1));
  for (const item of items) {
    let result;
    try {
      result = await schedule(item.id, item.url, false, false, run);
    } catch (error) {
      if (error.key === 'missingBookmark') continue;
      throw error;
    }
    if (result.status === 'paused' || result.status === 'cancelled') return;
    if (result.status === 'permission' && result.origin === originPattern(origin)) return;
    if (result.updated)
      chrome.runtime.sendMessage({ type: 'coverFilled', id: item.id }).catch(() => {});
  }
  await changeSession(origin, (current) =>
    current?.run === run && current.phase === 'filling' ? { origin, run, phase: 'idle' } : current,
  );
}

export function startFill(session) {
  if (session?.phase !== 'filling' || active.has(session.run)) return;
  active.add(session.run);
  // A worker restart can interrupt a pass. Its durable phase and cached covers let
  // the next library visit or browser startup pick up the remaining bookmarks.
  fill(session)
    .catch(console.error)
    .finally(() => active.delete(session.run));
}

export async function resumeSite(origin, expectedRun) {
  const next = await changeSession(origin, (current) => {
    if (!current || (expectedRun && expectedRun !== current.run)) return current;
    if (current.retryAt > Date.now()) return current;
    return { origin, probe: current.probe, run: crypto.randomUUID(), phase: 'filling' };
  });
  startFill(next);
  return next;
}

export async function wakeSessions(retryPaused) {
  for (const session of await allSessions()) {
    if (retryPaused && session.phase === 'paused') await resumeSite(session.origin, session.run);
    else startFill(session);
  }
}
