import { moveBookmarks } from '../../shared/move-bookmarks.js';
import { webUrl } from '../../shared/model.js';
import { $, t, countText, label, make, folderName, folderOptions } from '../../shared/ui.js';

const MANY_TABS = 15;

export function createOrganizer({ getTree, useBookmarkOrder, refresh, confirmAction, toast }) {
  const selected = new Set();
  let items = [],
    rangeStart,
    drag,
    marker,
    expandTimer,
    busy = false;

  function updateBar() {
    const count = drag ? drag.ids.length : selected.size;
    $('#selection-bar').hidden = count === 0;
    $('#selected-count').textContent = t('selectedCount', count);
    $('#choose-destination').disabled = busy;
    $('#clear-selection').disabled = busy;
    $('#delete-selection').disabled = busy;
    $('#open-selection').disabled =
      busy || !Array.from(selected).some((id) => webUrl(getTree()?.byId.get(id)?.url));
  }
  function paintCard(card) {
    const checked = selected.has(card.dataset.bookmarkId);
    card.classList.toggle('selected', checked);
    const checkbox = card.querySelector('.select-bookmark');
    if (checkbox) checkbox.checked = checked;
  }
  function updateSelection() {
    for (const card of document.querySelectorAll('.card[draggable="true"]')) paintCard(card);
    updateBar();
  }
  function clearSelection() {
    selected.clear();
    rangeStart = null;
    updateSelection();
  }
  function select(id, range) {
    if (busy) return;
    const start = range ? items.findIndex((item) => item.id === rangeStart) : -1;
    if (start !== -1) {
      const end = items.findIndex((item) => item.id === id);
      for (const item of items.slice(Math.min(start, end), Math.max(start, end) + 1)) {
        if (!item.managed) selected.add(item.id);
      }
    } else {
      if (selected.has(id)) selected.delete(id);
      else selected.add(id);
      rangeStart = id;
    }
    updateSelection();
  }
  function selectedIds() {
    return items.filter((item) => selected.has(item.id)).map((item) => item.id);
  }
  function prepareCard(card, item) {
    card.dataset.bookmarkId = item.id;
    if (item.managed) return;
    card.draggable = true;
    card.querySelector('.card-link').draggable = false;
    card.classList.toggle('selected', selected.has(item.id));
  }
  function addCheckbox(card, item) {
    if (item.managed) return;
    const checkbox = make('input', 'select-bookmark');
    checkbox.type = 'checkbox';
    label(checkbox, t('selectBookmark', item.title || item.url));
    checkbox.onclick = (event) => select(item.id, event.shiftKey);
    card.append(checkbox);
    paintCard(card);
  }
  function setItems(next) {
    items = next;
    if (selected.size) {
      const available = new Set(items.filter((item) => !item.managed).map((item) => item.id));
      for (const id of selected) if (!available.has(id)) selected.delete(id);
    }
    updateBar();
  }
  function clearMarker() {
    clearTimeout(expandTimer);
    if (marker) delete marker.dataset.dropEdge;
    marker = null;
  }
  function endDrag() {
    clearMarker();
    drag = null;
    document.body.classList.remove('dragging-bookmarks');
    updateBar();
  }
  function destination(event) {
    const row = event.target.closest('[data-folder-id]');
    if (row) return { element: row, edge: 'inside', parentId: row.dataset.folderId };
    const card = event.target.closest('.card[draggable="true"]');
    if (!card || drag.members.has(card.dataset.bookmarkId)) return null;
    const anchor = getTree().byId.get(card.dataset.bookmarkId);
    if (!anchor || anchor.parentId !== drag.commonParent) return null;
    const rect = card.getBoundingClientRect();
    const after = card.closest('.results').classList.contains('list')
      ? event.clientY >= rect.top + rect.height / 2
      : event.clientX >= rect.left + rect.width / 2;
    return {
      element: card,
      edge: after ? 'after' : 'before',
      parentId: anchor.parentId,
      anchorId: anchor.id,
      after,
    };
  }
  async function runAction(action) {
    if (busy) return;
    busy = true;
    $('#results').setAttribute('aria-busy', 'true');
    endDrag();
    try {
      await action();
    } catch {
      toast(t('error'));
    } finally {
      busy = false;
      updateBar();
      await refresh();
    }
  }
  function move(ids, target) {
    return runAction(async () => {
      const result = await navigator.locks.request('glancemark-bookmark-write', () =>
        moveBookmarks(ids, target),
      );
      if (result.ok) {
        clearSelection();
        if (target.anchorId) {
          useBookmarkOrder();
          toast(t('orderSaved'));
        } else toast(t('movedTo', folderName(getTree().byId.get(target.parentId))));
      } else toast(t('moveIncomplete', result.completed, ids.length));
    });
  }
  async function forEachBookmark(ids, action) {
    let completed = 0;
    for (const id of ids) {
      try {
        const [node] = await chrome.bookmarks.get(id);
        if (node.url && !node.unmodifiable && (await action(node))) completed++;
      } catch {
        // A native bookmark may disappear or become inaccessible after selection.
      }
    }
    return completed;
  }
  function openSelection() {
    const ids = selectedIds();
    const eligible = ids.filter((id) => webUrl(getTree().byId.get(id)?.url));
    const open = () =>
      runAction(async () => {
        const done = await forEachBookmark(eligible, async (node) => {
          if (!webUrl(node.url)) return false;
          await chrome.tabs.create({ url: node.url, active: false });
          return true;
        });
        toast(t('tabsOpened', done, ids.length));
      });
    if (eligible.length >= MANY_TABS) {
      confirmAction('openTabs', t('confirmOpenTabs', eligible.length), 'openTabs', false, open);
    } else void open();
  }
  function deleteSelection() {
    // Bind the confirmation to these exact native IDs, even if the collection changes meanwhile.
    const ids = selectedIds();
    confirmAction(
      'deleteSelected',
      t('confirmDeleteSelected', countText(ids.length, 'bookmark')),
      'remove',
      true,
      () =>
        runAction(async () => {
          const done = await navigator.locks.request('glancemark-bookmark-write', () =>
            forEachBookmark(ids, async (node) => {
              await chrome.bookmarks.remove(node.id);
              selected.delete(node.id);
              return true;
            }),
          );
          toast(
            done === ids.length
              ? t('deletedBookmarks', countText(done, 'bookmark'))
              : t('deleteIncomplete', done, ids.length),
          );
        }),
    );
  }
  function bind() {
    const results = $('#results');
    results.addEventListener(
      'click',
      (event) => {
        const link = event.target.closest('.card-link');
        if (!link || !(event.ctrlKey || event.metaKey || event.shiftKey)) return;
        const card = link.closest('.card[draggable="true"]');
        if (!card) return;
        event.preventDefault();
        event.stopPropagation();
        select(card.dataset.bookmarkId, event.shiftKey);
      },
      true,
    );
    results.addEventListener('dragstart', (event) => {
      const card = event.target.closest('.card[draggable="true"]');
      if (!card || busy) {
        event.preventDefault();
        return;
      }
      const id = card.dataset.bookmarkId;
      const ids = selected.has(id) ? selectedIds() : [id];
      const byId = getTree().byId;
      const parentId = byId.get(id).parentId;
      drag = {
        ids,
        members: new Set(ids),
        commonParent: ids.every((key) => byId.get(key).parentId === parentId) ? parentId : null,
      };
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('application/x-glancemark-bookmarks', 'move');
      document.body.classList.add('dragging-bookmarks');
      updateBar();
    });
    document.addEventListener('dragover', (event) => {
      if (!drag) return;
      event.preventDefault();
      const target = destination(event);
      event.dataTransfer.dropEffect = target ? 'move' : 'none';
      if (marker !== target?.element) {
        clearMarker();
        marker = target?.element;
        const twist = marker?.querySelector('.twist[aria-expanded="false"]');
        if (twist) expandTimer = setTimeout(() => twist.click(), 650);
      }
      if (marker) marker.dataset.dropEdge = target.edge;
    });
    document.addEventListener('dragleave', (event) => {
      if (marker?.contains(event.target) && !marker.contains(event.relatedTarget)) clearMarker();
    });
    document.addEventListener('drop', (event) => {
      if (!drag) return;
      event.preventDefault();
      const target = destination(event);
      if (target) void move(drag.ids, target);
      else {
        endDrag();
        void refresh();
      }
    });
    document.addEventListener('dragend', () => {
      if (drag) {
        endDrag();
        void refresh();
      }
    });
    $('#clear-selection').onclick = clearSelection;
    $('#delete-selection').onclick = deleteSelection;
    $('#open-selection').onclick = openSelection;
    $('#choose-destination').onclick = () => {
      folderOptions($('#move-folder'), getTree());
      $('#move-folder').selectedIndex = -1;
      $('#move-dialog').showModal();
    };
    $('#move-form').onsubmit = (event) => {
      event.preventDefault();
      const parentId = $('#move-folder').value;
      $('#move-dialog').close();
      void move(selectedIds(), { parentId });
    };
  }
  return {
    bind,
    prepareCard,
    addCheckbox,
    setItems,
    clearSelection,
    get active() {
      return busy || !!drag;
    },
  };
}
