import { writeCover, discardCover } from '../shared/cache.js';

export const failure = (key) => Object.assign(new Error(key), { key });
export async function lookup(id) {
  try {
    return (await chrome.bookmarks.get(id))[0];
  } catch {
    return null;
  }
}

export async function saveForCurrent(record) {
  if ((await lookup(record.id))?.url !== record.url) throw failure('missingBookmark');
  await writeCover(record);
  if ((await lookup(record.id))?.url !== record.url) {
    await discardCover(record.id, (old) => old.url === record.url);
    throw failure('missingBookmark');
  }
}

export async function thumbnail(blob, video = false) {
  const bitmap = await createImageBitmap(blob);
  try {
    if (video && bitmap.width <= 120) throw new Error('Missing thumbnail');
    const scale = Math.min(1, 800 / bitmap.width, 600 / bitmap.height);
    const canvas = new OffscreenCanvas(
      Math.max(1, Math.round(bitmap.width * scale)),
      Math.max(1, Math.round(bitmap.height * scale)),
    );
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#f4f3ed';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await canvas.convertToBlob({ type: 'image/webp', quality: 0.82 });
  } finally {
    bitmap.close();
  }
}

export function notify(id) {
  chrome.runtime.sendMessage({ type: 'coverChanged', id }).catch(() => {});
}
