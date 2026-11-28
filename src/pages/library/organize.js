import { moveBookmarks } from '../../shared/move-bookmarks.js';
import { $, t, label, make, folderName, folderOptions } from '../../shared/ui.js';

export function createOrganizer({ getTree, useBookmarkOrder, refresh, toast }) {
  const selected = new Set();
  let items = [],
    rangeStart,
    drag,
    marker,
    expandTimer,
    moving = false;

  function updateBar() {
    const count = drag ? drag.ids.length : selected.size;
    $('#selection-bar').hidden = count === 0;
    $('#selected-count').textContent = t('selectedCount', count);
    $('#choose-destination').disabled = moving;
    $('#clear-selection').disabled = moving;
  }
  function paintCard(card) {
    const checked = selected.has(card.dataset.bookmarkId);
    card.classList.toggle('selected', checked);
    card.querySelector('.select-bookmark').checked = checked;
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
    if (moving) return;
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
    const after = card.parentElement.classList.contains('list')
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
  async function move(ids, target) {
    if (!ids.length || moving) return;
    moving = true;
    $('#results').setAttribute('aria-busy', 'true');
    endDrag();
    try {
      const result = await navigator.locks.request('glancemark-bookmark-move', () =>
        moveBookmarks(ids, target),
      );
      if (result.ok) {
        clearSelection();
        if (target.anchorId) {
          useBookmarkOrder();
          toast(t('orderSaved'));
        } else toast(t('movedTo', folderName(getTree().byId.get(target.parentId))));
      } else toast(t('moveIncomplete', result.completed, ids.length));
    } catch {
      toast(t('error'));
    } finally {
      moving = false;
      updateBar();
      await refresh();
    }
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
      if (!card || moving) {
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
    setItems,
    clearSelection,
    get active() {
      return moving || !!drag;
    },
  };
}
