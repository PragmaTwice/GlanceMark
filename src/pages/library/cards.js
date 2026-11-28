import { isVideo, siteName } from '../../shared/model.js';
import { getCover } from '../../shared/cache.js';
import { t, make, icon, button, label, request } from '../../shared/ui.js';

export function createCards({ isCaptured, showMenu, toast, onPermissionChanged, prepareCard }) {
  const assets = new Set(),
    cardData = new WeakMap();
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries)
        if (entry.isIntersecting) {
          observer.unobserve(entry.target);
          loadCover(entry.target);
        }
    },
    { rootMargin: '160px' },
  );
  function safeLink(raw) {
    try {
      return ['https:', 'http:', 'file:', 'ftp:', 'chrome:', 'about:', 'mailto:'].includes(
        new URL(raw).protocol,
      );
    } catch {
      return false;
    }
  }
  function card(item) {
    const site = siteName(item.url) || t('unnamedSite'),
      video = isVideo(item.url);
    const el = make('article', 'card'),
      link = make('a', 'card-link');
    if (safeLink(item.url)) {
      link.href = item.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      if (/^(chrome|about|file):/.test(item.url))
        link.onclick = (event) => {
          event.preventDefault();
          chrome.tabs.create({ url: item.url }).catch(() => toast(t('openUnsupported')));
        };
    } else {
      link.href = '#';
      link.onclick = (event) => {
        event.preventDefault();
        toast(t('openUnsupported'));
      };
    }
    const title = item.title || item.url;
    link.setAttribute('aria-label', t('openBookmark', title));
    const tone = Array.from(site).reduce((sum, char) => sum + char.charCodeAt(0), 0) % 6;
    const cover = make('div', 'cover tone-' + tone);
    cover.setAttribute('aria-hidden', 'true');
    cover.append(make('span', 'monogram', site.slice(0, 2).toLocaleUpperCase()));
    const badge = make('span', 'type-mark');
    badge.append(icon(isCaptured(item.id) ? 'camera' : 'play'));
    badge.hidden = !video && !isCaptured(item.id);
    cover.append(badge);
    const body = make('div', 'card-body'),
      siteLine = make('div', 'site-line');
    siteLine.append(icon('web'), make('span', '', site));
    body.append(siteLine, make('h2', '', title));
    link.append(cover, body);
    link.title = title;
    const actions = make('div', 'card-actions'),
      menu = button('icon-button options', 'more');
    label(menu, t('more', title));
    menu.setAttribute('aria-expanded', 'false');
    menu.onclick = () => showMenu(menu, item);
    actions.append(menu);
    el.append(link, actions);
    prepareCard(el, item);
    cardData.set(el, { item, cover, actions, badge });
    observer.observe(el);
    return el;
  }
  function displayBlob(el, record) {
    if (!el.isConnected || !record?.blob) return;
    const { cover, badge } = cardData.get(el),
      img = make('img');
    const url = URL.createObjectURL(record.blob);
    assets.add(url);
    img.alt = '';
    img.draggable = false;
    img.src = url;
    cover.insertBefore(img, badge);
    cover.title = t({ capture: 'screenshot', video: 'videoImage', page: 'siteImage' }[record.kind]);
  }
  async function loadCover(el, retry = false) {
    const { item, actions } = cardData.get(el);
    actions.querySelector('.cover-action')?.remove();
    try {
      const cached = await getCover(item.id);
      if (!el.isConnected) return;
      if (cached?.url === item.url && cached.blob) {
        displayBlob(el, cached);
        return;
      }
      const res = await request({ type: 'getCover', id: item.id, url: item.url, retry });
      if (!el.isConnected) return;
      if (res.status === 'ready') {
        const record = await getCover(item.id);
        if (record?.url === item.url) displayBlob(el, record);
        return;
      }
      if (res.status === 'unsupported') return;
      const grant = res.status === 'permission',
        key = grant ? 'getCover' : 'retryCover';
      const b = button('cover-action', grant ? 'image' : 'refresh', t(key));
      b.title = grant
        ? t('getCoverHint', siteName(res.origin))
        : t(res.status === 'absent' ? 'noCover' : 'coverFailed');
      b.onclick = async () => {
        b.disabled = true;
        try {
          if (grant && !(await chrome.permissions.request({ origins: [res.origin] }))) {
            toast(t('permissionDenied'));
            return;
          }
          if (grant) onPermissionChanged();
          else await loadCover(el, true);
        } catch {
          toast(t('error'));
        } finally {
          b.disabled = false;
        }
      };
      actions.append(b);
    } catch {
      if (el.isConnected) el.querySelector('.cover').title = t('coverFailed');
    }
  }
  return {
    card,
    clear() {
      observer.disconnect();
      for (const url of assets) URL.revokeObjectURL(url);
      assets.clear();
    },
  };
}
