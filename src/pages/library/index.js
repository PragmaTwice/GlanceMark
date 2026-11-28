import { createCards } from './cards.js';
import { createOrganizer } from './organize.js';
import { renderNavigation } from './navigation.js';
import { webUrl, isVideo, indexTree, defaultFolder } from '../../shared/model.js';
import { capturedIds } from '../../shared/cache.js';
import {
  $,
  t,
  countText,
  localize,
  make,
  button,
  icon,
  folderName,
  folderPath,
  folderOptions,
  request,
} from '../../shared/ui.js';

const PAGE = 48;
let tree,
  captures = new Set(),
  scope = 'all',
  type = 'all',
  query = '',
  limit = PAGE;
let sort = localStorage.getItem('sort') || 'new',
  view = localStorage.getItem('view') === 'list' ? 'list' : 'grid';
let expanded = new Set(),
  menuTrigger,
  editor,
  confirmTask,
  toastTimer,
  reloadTimer,
  pageObserver,
  version = 0;
const organizer = createOrganizer({
  getTree: () => tree,
  useBookmarkOrder: () => {
    sort = 'manual';
    $('#sort').value = sort;
    localStorage.setItem('sort', sort);
  },
  refresh: reload,
  confirmAction,
  toast,
});
const cards = createCards({
  isCaptured: (id) => captures.has(id),
  showMenu,
  toast,
  onPermissionChanged: results,
  prepareCard: organizer.prepareCard,
});

function toast(message) {
  clearTimeout(toastTimer);
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  toastTimer = setTimeout(() => {
    $('#toast').hidden = true;
  }, 4000);
}
function drawer(open) {
  document.body.classList.toggle('drawer-open', open);
  $('#open-side').setAttribute('aria-expanded', String(open));
  if (open) $('#close-side').focus();
}
function navigate(next) {
  organizer.clearSelection();
  scope = next;
  type = 'all';
  query = '';
  limit = PAGE;
  $('#search').value = '';
  drawer(false);
  render();
  window.scrollTo(0, 0);
}

function selection() {
  if (scope === 'all') return tree.items;
  if (scope === 'captures') return tree.items.filter((item) => captures.has(item.id));
  return tree.items.filter((item) => item.ancestors.includes(scope));
}
function filters() {
  $('#filters').replaceChildren(
    ...[
      ['all', 'all', null],
      ['videos', 'videos', 'play'],
      ['pages', 'webPages', 'web'],
    ].map(([id, key, glyph]) => {
      const el = button('filter', glyph, t(key));
      el.setAttribute('aria-pressed', String(id === type));
      el.onclick = () => {
        type = id;
        limit = PAGE;
        results();
        $('#filters').children[['all', 'videos', 'pages'].indexOf(id)].focus();
      };
      return el;
    }),
  );
  for (const name of ['grid', 'list'])
    $('#' + name).setAttribute('aria-pressed', String(view === name));
  $('#clear-search').hidden = !query;
  $('#search-key').hidden = !!query;
}

function closeMenu(focus = false) {
  $('#card-menu').hidden = true;
  if (menuTrigger) {
    menuTrigger.setAttribute('aria-expanded', 'false');
    if (focus) menuTrigger.focus();
  }
  menuTrigger = null;
}
function confirmAction(title, message, action, danger, callback) {
  $('#confirm-title').textContent = t(title);
  $('#confirm-message').textContent = message;
  $('#confirm-action').textContent = t(action);
  $('#confirm-action').classList.toggle('danger', danger);
  confirmTask = callback;
  $('#confirm').showModal();
}
function showMenu(el, item) {
  if (menuTrigger === el) {
    closeMenu(true);
    return;
  }
  closeMenu();
  const menu = $('#card-menu');
  function action(key, glyph, handler, danger = false) {
    const b = button(danger ? 'danger' : '', glyph, t(key));
    b.onclick = () => {
      closeMenu(true);
      handler();
    };
    menu.append(b);
  }
  menu.replaceChildren();
  if (!item.managed) action('editBookmark', 'edit', () => edit('edit', item));
  if (captures.has(item.id))
    action('autoCover', 'refresh', () =>
      confirmAction(
        'autoCover',
        t('autoConfirm', item.title || t('noTitle')),
        'restore',
        false,
        async () => {
          await request({ type: 'resetCover', id: item.id, url: item.url });
          toast(t('coverReset'));
          await reload();
        },
      ),
    );
  action('help', 'help', () => $('#help').showModal());
  if (!item.managed)
    action(
      'removeBookmark',
      'trash',
      () =>
        confirmAction(
          'removeBookmark',
          t('confirmDelete', item.title || t('noTitle')),
          'remove',
          true,
          async () => {
            await chrome.bookmarks.remove(item.id);
            await reload();
            toast(t('bookmarkDeleted'));
          },
        ),
      true,
    );
  menu.hidden = false;
  menuTrigger = el;
  el.setAttribute('aria-expanded', 'true');
  const box = el.getBoundingClientRect();
  menu.style.left =
    Math.max(6, Math.min(innerWidth - menu.offsetWidth - 6, box.right - menu.offsetWidth)) + 'px';
  menu.style.top =
    (box.bottom + menu.offsetHeight > innerHeight - 4
      ? Math.max(4, box.top - menu.offsetHeight)
      : box.bottom + 3) + 'px';
  menu.firstElementChild.focus();
}

function emptyState(title, detail, glyph, actionKey, callback) {
  const box = make('div', 'empty');
  box.append(icon(glyph), make('h2', '', t(title)), make('p', '', t(detail)));
  const b = button('secondary', null, t(actionKey));
  b.onclick = callback;
  box.append(b);
  return box;
}
function stopPaging() {
  pageObserver?.disconnect();
  pageObserver = null;
  $('#progress').hidden = true;
}
function renderBookmarkPages(root, bookmarks) {
  const progress = $('#progress');
  let shown = 0;
  function append() {
    const end = Math.min(limit, bookmarks.length);
    const batch = document.createDocumentFragment();
    for (; shown < end; shown++) batch.append(cards.card(bookmarks[shown]));
    root.append(batch);
    if (shown === bookmarks.length) stopPaging();
    else {
      progress.hidden = false;
      progress.textContent = t('shownOf', shown, bookmarks.length);
      pageObserver.observe(root.lastElementChild);
    }
  }
  if (bookmarks.length > limit) {
    pageObserver = new IntersectionObserver(
      (entries, observer) => {
        if (
          !entries.some((entry) => entry.isIntersecting && entry.target === root.lastElementChild)
        )
          return;
        observer.disconnect();
        limit += PAGE;
        append();
      },
      { rootMargin: '0px 0px 320px 0px' },
    );
  }
  append();
}
function results() {
  if (!tree) return;
  stopPaging();
  closeMenu();
  cards.clear();
  const root = $('#results');
  root.replaceChildren();
  root.className = view === 'list' ? 'results list' : 'results';
  filters();
  const base = selection();
  const term = query.trim().toLocaleLowerCase();
  const filtered = base.filter(
    (item) =>
      (!term || (item.title + ' ' + item.url).toLocaleLowerCase().includes(term)) &&
      (type === 'all' || (type === 'videos') === isVideo(item.url)),
  );
  if (sort !== 'manual')
    filtered.sort(
      sort === 'az'
        ? (a, b) =>
            (a.title || a.url).localeCompare(b.title || b.url, chrome.i18n.getUILanguage(), {
              numeric: true,
            })
        : (a, b) => (sort === 'old' ? 1 : -1) * ((a.dateAdded || 0) - (b.dateAdded || 0)),
    );
  organizer.setItems(filtered);
  const folder = tree.byId.get(scope);
  const heading = folder
    ? folderName(folder)
    : t(scope === 'captures' ? 'screenshots' : 'allBookmarks');
  $('#heading').textContent = heading;
  document.title = heading + ' · GlanceMark';
  $('#crumb').replaceChildren(
    icon(folder ? 'folder' : 'stack'),
    document.createTextNode(
      folder?.ancestors.length
        ? folderPath(tree.byId.get(folder.ancestors.at(-1)), tree)
        : t('library'),
    ),
  );
  const summaries = [countText(filtered.length, 'bookmark')];
  if (!term && type === 'all' && scope !== 'captures') {
    const n =
      scope === 'all'
        ? tree.folders.length
        : tree.folders.filter((f) => f.ancestors.includes(scope)).length;
    summaries.push(countText(n, 'folder'));
  }
  $('#summary').textContent = summaries.join('  ·  ');
  if (filtered.length) renderBookmarkPages(root, filtered);
  else if (term || type !== 'all')
    root.append(
      emptyState('noResults', 'emptyFilter', 'search', 'clearFilters', () => navigate(scope)),
    );
  else if (scope === 'captures')
    root.append(
      emptyState('emptyCapture', 'emptyCaptureDetail', 'camera', 'help', () =>
        $('#help').showModal(),
      ),
    );
  else
    root.append(
      emptyState(
        folder ? 'emptyFolder' : 'emptyLibrary',
        folder ? 'emptyFolderDetail' : 'emptyLibraryDetail',
        'bookmark',
        'addBookmark',
        () => edit('add'),
      ),
    );
  root.setAttribute('aria-busy', 'false');
}
function render() {
  renderNavigation({ tree, captures, scope, expanded, navigate });
  results();
}

function edit(mode, item) {
  if (!tree) return;
  editor = { mode, item };
  const isFolder = mode === 'folder';
  $('#editor-title').textContent = t(
    isFolder ? 'newFolder' : item ? 'editBookmark' : 'addBookmark',
  );
  $('#name-label').textContent = t(isFolder ? 'folderName' : 'title');
  $('#folder-label').textContent = t(isFolder ? 'parentFolder' : 'folder');
  $('#name').value = item?.title || '';
  $('#address').value = item?.url || '';
  $('#address').required = !isFolder;
  $('#address').setCustomValidity('');
  $('#url-field').hidden = isFolder;
  folderOptions(
    $('#parent'),
    tree,
    item?.parentId ||
      (tree.byId.get(scope) && !tree.byId.get(scope).managed ? scope : defaultFolder(tree.folders)),
  );
  $('#form-error').hidden = true;
  $('#submit').textContent = t(isFolder ? 'create' : item ? 'save' : 'addBookmark');
  $('#editor').showModal();
  $('#name').focus();
}
async function submit(event) {
  event.preventDefault();
  const { mode, item } = editor;
  const title = $('#name').value.trim(),
    url = $('#address').value.trim(),
    parentId = $('#parent').value;
  if (!title) {
    $('#name').value = '';
    $('#name').reportValidity();
    return;
  }
  if (mode !== 'folder' && !webUrl(url) && url !== item?.url) {
    $('#address').setCustomValidity(t('invalidUrl'));
    $('#address').reportValidity();
    return;
  }
  $('#submit').disabled = true;
  try {
    if (mode === 'edit') {
      await chrome.bookmarks.update(item.id, url === item.url ? { title } : { title, url });
      if (parentId !== item.parentId) {
        try {
          await chrome.bookmarks.move(item.id, { parentId });
        } catch {
          throw new Error(t('editPartial'));
        }
      }
    } else
      await chrome.bookmarks.create(
        mode === 'folder' ? { title, parentId } : { title, url, parentId },
      );
    for (const id of [...(tree.byId.get(parentId)?.ancestors || []), parentId]) expanded.add(id);
    $('#editor').close();
    await reload();
    toast(t(mode === 'folder' ? 'folderCreated' : 'bookmarkSaved'));
  } catch (error) {
    $('#form-error').hidden = false;
    $('#form-error').textContent = error.message || t('error');
  } finally {
    $('#submit').disabled = false;
  }
}
async function reload() {
  if (organizer.active) return;
  clearTimeout(reloadTimer);
  const seq = ++version;
  try {
    const [[root], ids] = await Promise.all([chrome.bookmarks.getTree(), capturedIds()]);
    if (seq !== version || organizer.active) return;
    const first = !tree;
    tree = indexTree(root);
    captures = new Set(ids.filter((id) => tree.byId.has(id)));
    if (first) expanded = new Set(tree.folders.filter((f) => !f.ancestors.length).map((f) => f.id));
    if (!['all', 'captures'].includes(scope) && !tree.byId.has(scope)) scope = 'all';
    render();
  } catch {
    if (seq !== version) return;
    stopPaging();
    $('#heading').textContent = t('libraryError');
    $('#results').replaceChildren(
      emptyState('libraryError', 'unavailable', 'bookmark', 'reload', reload),
    );
    $('#results').setAttribute('aria-busy', 'false');
  }
}
function scheduleReload() {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(reload, 70);
}
function init() {
  localize();
  organizer.bind();
  $('#sort').value = sort;
  $('#clear-search').hidden = true;
  $('#heading').textContent = t('loading');
  $('#home').onclick = () => navigate('all');
  $('#open-side').onclick = () => drawer(true);
  $('#close-side').onclick = $('#shade').onclick = () => drawer(false);
  $('#add').onclick = () => edit('add');
  $('#new-folder').onclick = () => edit('folder');
  $('#guide').onclick = () => $('#help').showModal();
  for (const b of document.querySelectorAll('.close-dialog'))
    b.onclick = () => b.closest('dialog').close();
  $('#search').oninput = () => {
    query = $('#search').value;
    limit = PAGE;
    results();
  };
  $('#clear-search').onclick = () => {
    $('#search').value = '';
    $('#search').oninput();
    $('#search').focus();
  };
  $('#sort').onchange = () => {
    sort = $('#sort').value;
    localStorage.setItem('sort', sort);
    results();
  };
  for (const mode of ['grid', 'list'])
    $('#' + mode).onclick = () => {
      view = mode;
      localStorage.setItem('view', view);
      results();
    };
  $('#editor-form').onsubmit = submit;
  $('#address').oninput = () => $('#address').setCustomValidity('');
  $('#confirm-action').onclick = async () => {
    $('#confirm-action').disabled = true;
    $('#confirm .close-dialog').disabled = true;
    try {
      await confirmTask();
    } catch (error) {
      toast(error.message || t('error'));
    } finally {
      $('#confirm').close();
      $('#confirm-action').disabled = false;
      $('#confirm .close-dialog').disabled = false;
    }
  };
  $('#confirm').addEventListener('cancel', (event) => {
    if ($('#confirm-action').disabled) event.preventDefault();
  });
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('#card-menu,.options')) closeMenu();
  });
  document.addEventListener('focusin', (e) => {
    if (menuTrigger && !e.target.closest('#card-menu,.options')) closeMenu();
  });
  window.addEventListener('scroll', () => closeMenu(), true);
  window.addEventListener('resize', () => closeMenu());
  document.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape') {
      closeMenu(true);
      drawer(false);
    }
    if (
      e.key === '/' &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !e.target.closest('input,textarea,select')
    ) {
      e.preventDefault();
      $('#search').focus();
    }
  });
  for (const event of [
    'onCreated',
    'onChanged',
    'onMoved',
    'onRemoved',
    'onChildrenReordered',
    'onImportEnded',
  ])
    chrome.bookmarks[event].addListener(scheduleReload);
  chrome.runtime.onMessage.addListener((m) => {
    if (m.type === 'coverChanged') scheduleReload();
  });
  chrome.permissions.onAdded.addListener(scheduleReload);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') scheduleReload();
  });
  reload();
}

if (globalThis.chrome?.bookmarks) init();
else {
  $('#heading').textContent = 'GlanceMark';
  $('#summary').textContent = 'Load this extension in Chrome, then open your bookmark manager.';
}
