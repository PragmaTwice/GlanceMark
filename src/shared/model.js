export function webUrl(raw, base) {
  try {
    const url = new URL(raw, base);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

export function siteName(raw) {
  try {
    const url = new URL(raw);
    return url.hostname.replace(/^www\./, '') || url.protocol.slice(0, -1);
  } catch {
    return '';
  }
}

export function originPattern(raw) {
  const url = webUrl(raw);
  return url ? url.protocol + '//' + url.hostname + '/*' : null;
}

export function youtubeId(raw) {
  const url = webUrl(raw);
  if (!url) return null;
  const parts = url.pathname.split('/').filter(Boolean);
  let id;
  if (url.hostname === 'youtu.be') id = parts[0];
  else if (
    /^(?:(?:www|m|music)\.)?youtube\.com$/.test(url.hostname) ||
    /^(?:www\.)?youtube-nocookie\.com$/.test(url.hostname)
  ) {
    if (url.pathname === '/watch') id = url.searchParams.get('v');
    else if (['shorts', 'embed', 'live', 'v'].includes(parts[0])) id = parts[1];
  }
  return /^[\w-]{11}$/.test(id || '') ? id : null;
}

export function isVideo(raw) {
  if (youtubeId(raw)) return true;
  const url = webUrl(raw);
  if (!url) return false;
  const site = siteName(raw);
  return (
    (/(^|\.)bilibili\.com$/.test(site) && /^\/(video|bangumi\/play)\//.test(url.pathname)) ||
    site === 'b23.tv' ||
    (/(^|\.)vimeo\.com$/.test(site) && /\/\d+\/?$/.test(url.pathname)) ||
    /\.(mp4|m4v|webm|mov)$/i.test(url.pathname)
  );
}

export function indexTree(root) {
  const items = [],
    folders = [],
    byId = new Map();
  function walk(node, ancestors, managed) {
    const item = { ...node, ancestors, managed: managed || !!node.unmodifiable };
    byId.set(node.id, item);
    if (node.url !== undefined) {
      items.push(item);
      return 1;
    }
    folders.push(item);
    item.count = (node.children || []).reduce(
      (sum, child) => sum + walk(child, [...ancestors, node.id], item.managed),
      0,
    );
    return item.count;
  }
  for (const node of root.children || []) walk(node, [], false);
  return { items, folders, byId };
}

export function defaultFolder(folders) {
  return (
    folders.find((f) => !f.managed && f.folderType === 'other') ||
    folders.find((f) => !f.managed && f.id === '2') ||
    folders.find((f) => !f.managed)
  )?.id;
}
