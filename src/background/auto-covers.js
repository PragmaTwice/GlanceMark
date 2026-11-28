import { webUrl, originPattern, youtubeId } from '../shared/model.js';
import { getCover } from '../shared/cache.js';
import { failure, lookup, saveForCurrent, thumbnail } from './images.js';

const DAY = 86400000;
const queued = [],
  pending = new Map();
let running = 0,
  parserSetup;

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

async function readRemote(raw, limit, html = false) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const response = await fetch(raw, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      signal: controller.signal,
    });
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

async function resolveCover(id, url, retry) {
  if ((await lookup(id))?.url !== url) throw failure('missingBookmark');
  const cached = await getCover(id);
  if (cached?.url === url) {
    if (cached.blob) return { status: 'ready' };
    if (!retry && cached.until > Date.now()) return { status: cached.kind };
  }
  if (!webUrl(url)) return { status: 'unsupported' };
  const video = youtubeId(url);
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
      let imageUrl = cached?.url === url ? cached.imageUrl : null;
      if (!imageUrl || retry) {
        const html = await (await readRemote(url, 512 * 1024, true)).text();
        await parser();
        imageUrl = await chrome.runtime.sendMessage({ type: 'parseMetadata', url, html });
      }
      if (!webUrl(imageUrl)) {
        await saveForCurrent({ id, url, kind: 'absent', until: Date.now() + DAY });
        return { status: 'absent' };
      }
      const imageAccess = await needAccess(imageUrl);
      if (imageAccess) {
        await saveForCurrent({ id, url, kind: 'metadata', imageUrl });
        return imageAccess;
      }
      blob = await thumbnail(await readRemote(imageUrl, 8 * 1024 * 1024));
    }
    await saveForCurrent({ id, url, kind: video ? 'video' : 'page', blob });
    return { status: 'ready' };
  } catch (error) {
    if (error.key) throw error;
    await saveForCurrent({ id, url, kind: 'failed', until: Date.now() + 15 * 60000 });
    return { status: 'failed' };
  }
}

function pump() {
  while (running < 3 && queued.length) {
    const job = queued.shift();
    running++;
    resolveCover(job.id, job.url, job.retry)
      .then(job.resolve, job.reject)
      .finally(() => {
        pending.delete(job.key);
        running--;
        pump();
      });
  }
}

export function schedule(id, url, retry = false, foreground = true) {
  const key = JSON.stringify([id, url]);
  if (pending.has(key)) return pending.get(key);
  const promise = new Promise((resolve, reject) => {
    const job = { key, id, url, retry, resolve, reject };
    if (foreground) queued.unshift(job);
    else queued.push(job);
  });
  pending.set(key, promise);
  pump();
  return promise;
}

export function prefetch(node) {
  if (node?.url && pending.size < 12) schedule(node.id, node.url, false, false).catch(() => {});
}
