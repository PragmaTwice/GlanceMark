import { isVideo, siteName } from '../../shared/model.js';
import { getCover } from '../../shared/cache.js';
import { t, make, icon, button, label, request } from '../../shared/ui.js';

export function createCards({
  isCaptured,
  showMenu,
  openSiteSettings,
  toast,
  onPermissionChanged,
  prepareCard,
  addCheckbox,
}) {
  const assets = new Map(),
    cardData = new WeakMap();
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries)
        if (entry.isIntersecting && entry.target.isConnected && cardData.has(entry.target)) {
          observer.unobserve(entry.target);
          activate(entry.target);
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
    const site = siteName(item.url) || t('unnamedSite');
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
    const body = make('div', 'card-body'),
      siteLine = make('div', 'site-line', site);
    body.append(siteLine, make('h2', '', title));
    link.append(cover, body);
    link.title = title;
    el.append(link);
    prepareCard(el, item);
    cardData.set(el, { item, cover, siteLine });
    observer.observe(el);
    return el;
  }
  // A shell already has a working link, title, and the same dimensions as the interactive card.
  function activate(el) {
    const data = cardData.get(el);
    if (!data || data.actions) return;
    const { item, cover, siteLine } = data;
    cover.append(make('span', 'monogram', siteLine.textContent.slice(0, 2).toLocaleUpperCase()));
    const badge = make('span', 'type-mark');
    badge.append(icon(isCaptured(item.id) ? 'camera' : 'play'));
    badge.hidden = !isVideo(item.url) && !isCaptured(item.id);
    cover.append(badge);
    siteLine.prepend(icon('web'));
    const actions = make('div', 'card-actions'),
      menu = button('icon-button options', 'more');
    label(menu, t('more', item.title || item.url));
    menu.setAttribute('aria-expanded', 'false');
    menu.onclick = () => showMenu(menu, item);
    actions.append(menu);
    el.append(actions);
    addCheckbox(el, item);
    Object.assign(data, { actions, badge });
  }
  function displayBlob(el, record) {
    if (!el.isConnected || !record?.blob || assets.has(el)) return;
    const { cover, badge } = cardData.get(el),
      img = make('img');
    const url = URL.createObjectURL(record.blob);
    assets.set(el, url);
    el.querySelector('.cover-action')?.remove();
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
      if (!el.isConnected || assets.has(el)) return;
      if (res.status === 'ready') {
        const record = await getCover(item.id);
        if (record?.url === item.url) displayBlob(el, record);
        return;
      }
      if (res.status === 'unsupported' || res.status === 'cancelled') return;
      const paused = res.status === 'paused';
      const grant = res.status === 'permission',
        key = paused ? 'siteCoverSettings' : grant ? 'getCover' : 'retryCover';
      const b = button('cover-action', grant ? 'image' : 'refresh', t(key));
      b.title = grant
        ? t('getCoverHint', siteName(res.origin))
        : t(paused ? 'sitePausedHint' : res.status === 'absent' ? 'noCover' : 'coverFailed');
      b.onclick = async () => {
        b.disabled = true;
        try {
          if (paused || (grant && !res.imageHost)) {
            await openSiteSettings(item.url);
            return;
          }
          if (grant) {
            if (!(await chrome.permissions.request({ origins: [res.origin] }))) {
              toast(t('permissionDenied'));
              return;
            }
            await request({ type: 'resumeSite', origin: new URL(item.url).origin });
            onPermissionChanged();
          } else await loadCover(el, true);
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
    activate,
    async showFilled(id) {
      const el = document.querySelector('.card[data-bookmark-id="' + CSS.escape(id) + '"]');
      const data = cardData.get(el);
      if (!data?.actions || assets.has(el)) return;
      const record = await getCover(id);
      if (record?.url === data.item.url) displayBlob(el, record);
    },
    release(el) {
      observer.unobserve(el);
      const url = assets.get(el);
      if (url) URL.revokeObjectURL(url);
      assets.delete(el);
      cardData.delete(el);
    },
    clear() {
      observer.disconnect();
      for (const url of assets.values()) URL.revokeObjectURL(url);
      assets.clear();
    },
  };
}
