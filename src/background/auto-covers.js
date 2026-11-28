import { webUrl, originPattern, youtubeId } from '../shared/model.js';
import { getCover } from '../shared/cache.js';
import { failure, lookup, saveForCurrent, thumbnail } from './images.js';
import { changeSession, getSession } from './site-sessions.js';

const DAY = 86400000;
const queued = [],
  pending = new Map(),
  running = new Set();
let parserSetup;

async function parser() {
  if (!parserSetup)
    parserSetup = (async () => {
      const url = chrome.runtime.getURL('offscreen/parser.html');
      const contexts = await chrome.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
        documentUrls: [url],
      });
      if (!contexts.length)
        await chrome.offscreen.createDocument({
          url: 'offscreen/parser.html',
          reasons: ['DOM_PARSER'],
          justification: 'Read share-image metadata from a bookmarked page.',
        });
    })().finally(() => {
      parserSetup = undefined;
    });
  return parserSetup;
}

async function readRemote(raw, limit, html = false, session) {
  const useSession = session && new URL(raw).origin === session.origin;
  if (session) {
    const current = await getSession(session.origin);
    if (current?.run !== session.run || current.phase === 'paused') throw failure('sessionChanged');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const response = await fetch(raw, {
      credentials: useSession ? 'include' : 'omit',
      cache: useSession ? 'no-store' : 'default',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      signal: controller.signal,
    });
    if (
      response.headers.get('cf-mitigated') === 'challenge' ||
      (useSession && [401, 403, 429].includes(response.status))
    ) {
      if (useSession) {
        const error = failure('sitePaused');
        if (response.status === 429) {
          const after = response.headers.get('Retry-After') || '';
          const end = /^\d+$/.test(after) ? Date.now() + Number(after) * 1000 : Date.parse(after);
          error.retryAt = Math.max(Date.now() + 60000, end || 0);
        }
        throw error;
      }
      throw new Error('Site verification required');
    }
    if (!response.ok || !response.body) throw new Error('Unavailable');
    const type = response.headers.get('content-type') || '';
    if (html ? !/text\/html|application\/xhtml\+xml/i.test(type) : !/^image\//i.test(type))
      throw new Error('Unsupported media');
    const reader = response.body.getReader(),
      chunks = [];
    let length = 0;
    while (length < limit) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.length;
      if (!html && length > limit) throw new Error('Image too large');
      chunks.push(length <= limit ? value : value.slice(0, value.length - (length - limit)));
    }
    if (html && length >= limit) await reader.cancel();
    return new Blob(chunks, { type });
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

// HTML and image hosts are granted individually, directly from a click in the library.
async function needAccess(raw) {
  const origin = originPattern(raw);
  if (!origin) return { status: 'absent' };
  return (await chrome.permissions.contains({ origins: [origin] }))
    ? null
    : { status: 'permission', origin };
}

async function resolveCover(id, url, retry, run) {
  if ((await lookup(id))?.url !== url) throw failure('missingBookmark');
  const cached = await getCover(id);
  if (cached?.url === url && cached.blob) return { status: 'ready' };
  if (!webUrl(url)) return { status: 'unsupported' };
  const video = youtubeId(url);
  const origin = new URL(url).origin;
  const session = video ? undefined : await getSession(origin);
  if (run && session?.run !== run) return { status: 'cancelled' };
  if (session?.phase === 'paused') return { status: 'paused' };
  if (!retry && cached?.url === url && cached.run === session?.run && cached.until > Date.now())
    return { status: cached.kind };
  try {
    let blob;
    if (video) {
      for (const name of ['maxresdefault', 'mqdefault']) {
        try {
          blob = await thumbnail(
            await readRemote(
              'https://i.ytimg.com/vi/' + video + '/' + name + '.jpg',
              6 * 1024 * 1024,
            ),
            true,
          );
          break;
        } catch {
          /* Some videos only publish the smaller thumbnail. */
        }
      }
      if (!blob) throw new Error('Video cover unavailable');
    } else {
      const pageAccess = await needAccess(url);
      if (pageAccess) return pageAccess;
      let imageUrl = cached?.url === url && cached.run === session?.run ? cached.imageUrl : null;
      if (!imageUrl || retry) {
        const html = await (await readRemote(url, 512 * 1024, true, session)).text();
        await parser();
        imageUrl = await chrome.runtime.sendMessage({ type: 'parseMetadata', url, html });
      }
      if (!webUrl(imageUrl)) {
        await saveForCurrent({
          id,
          url,
          run: session?.run,
          kind: 'absent',
          until: Date.now() + DAY,
        });
        return { status: 'absent' };
      }
      const imageAccess = await needAccess(imageUrl);
      if (imageAccess) {
        await saveForCurrent({ id, url, run: session?.run, kind: 'metadata', imageUrl });
        return { ...imageAccess, imageHost: true };
      }
      blob = await thumbnail(await readRemote(imageUrl, 8 * 1024 * 1024, false, session));
    }
    await saveForCurrent({ id, url, kind: video ? 'video' : 'page', blob });
    return { status: 'ready', updated: true };
  } catch (error) {
    if (error.key === 'sessionChanged') return { status: 'cancelled' };
    if (error.key === 'sitePaused') {
      const next = await changeSession(origin, (current) =>
        current?.run === session.run
          ? { ...current, phase: 'paused', probe: id, retryAt: error.retryAt || 0 }
          : current,
      );
      if (next?.run !== session.run) return { status: 'cancelled' };
      chrome.runtime.sendMessage({ type: 'sitePaused', origin }).catch(() => {});
      return { status: 'paused' };
    }
    if (error.key) throw error;
    await saveForCurrent({
      id,
      url,
      run: session?.run,
      kind: 'failed',
      until: Date.now() + 15 * 60000,
    });
    return { status: 'failed' };
  }
}

function pump() {
  while (running.size < 3 && queued.length) {
    const index = queued.findIndex((job) => !running.has(job.origin));
    if (index < 0) return;
    const [job] = queued.splice(index, 1);
    running.add(job.origin);
    resolveCover(job.id, job.url, job.retry, job.run)
      .then(job.resolve, job.reject)
      .finally(() => {
        pending.delete(job.key);
        running.delete(job.origin);
        pump();
      });
  }
}

export function schedule(id, url, retry = false, foreground = true, run) {
  const key = JSON.stringify([id, url, run]);
  if (pending.has(key)) return pending.get(key);
  const promise = new Promise((resolve, reject) => {
    const job = { key, id, url, origin: webUrl(url)?.origin, run, retry, resolve, reject };
    if (foreground) queued.unshift(job);
    else queued.push(job);
  });
  pending.set(key, promise);
  pump();
  return promise;
}

export async function prefetch(node) {
  const origin = webUrl(node?.url)?.origin;
  if (!origin) return;
  if (pending.size < 12) return schedule(node.id, node.url, false, false);
  const session = await getSession(origin);
  if (session && session.phase !== 'paused')
    return schedule(node.id, node.url, false, false, session.run);
}
