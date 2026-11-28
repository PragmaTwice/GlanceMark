const SHELL_LIMIT = 1000;
const OVERSCAN_ROWS = 2;

export function createCardLayout(root, cards) {
  let records = [],
    columns = 0,
    pitch = 0,
    measuredWidth = -1,
    frame = 0,
    dragRow = null;
  const mounted = new Map();

  function appendCards(parent, start, end) {
    const batch = document.createDocumentFragment();
    for (let index = start; index < end; index++) batch.append(cards.card(records[index]));
    parent.append(batch);
  }
  function mount(row) {
    const element = document.createElement('div');
    element.className = 'virtual-row';
    element.dataset.row = row;
    element.style.top = row * pitch + 'px';
    appendCards(element, row * columns, Math.min(records.length, (row + 1) * columns));
    // Keep native focus traversal in bookmark order, even when scrolling backwards.
    const successor = Array.from(root.children).find((child) => Number(child.dataset.row) > row);
    root.insertBefore(element, successor || null);
    mounted.set(row, element);
    return element;
  }
  function unmount(row, element) {
    for (const card of element.children) cards.release(card);
    element.remove();
    mounted.delete(row);
  }
  function measure(bounds) {
    const oldColumns = columns,
      oldPitch = pitch;
    const documentTop = scrollY + bounds.top;
    const style = getComputedStyle(root);
    const nextColumns = root.classList.contains('list')
      ? 1
      : style.gridTemplateColumns.split(' ').length;
    if (columns !== nextColumns) {
      for (const [row, element] of mounted) unmount(row, element);
      columns = nextColumns;
    }
    const sample = mounted.values().next().value || mount(0);
    const gap = parseFloat(style.rowGap);
    pitch = sample.getBoundingClientRect().height + gap;
    if (pitch <= gap) return;
    measuredWidth = bounds.width;
    const rows = Math.ceil(records.length / columns);
    root.style.height = rows * pitch - gap + 'px';
    for (const [row, element] of mounted) element.style.top = row * pitch + 'px';
    if (oldPitch && bounds.top < 0 && (oldColumns !== columns || oldPitch !== pitch)) {
      // Keep the same bookmark in view when the grid reflows; stay at the end if it was visible.
      const oldRow = -bounds.top / oldPitch;
      const newRow = Math.floor((Math.floor(oldRow) * oldColumns) / columns) + (oldRow % 1);
      window.scrollTo(
        0,
        bounds.bottom <= innerHeight
          ? document.documentElement.scrollHeight
          : documentTop + newRow * pitch,
      );
    }
  }
  function layoutRows() {
    frame = 0;
    if (records.length <= SHELL_LIMIT) return;
    let bounds = root.getBoundingClientRect();
    if (bounds.width !== measuredWidth) {
      measure(bounds);
      bounds = root.getBoundingClientRect();
    }
    if (!pitch) return;
    const rows = Math.ceil(records.length / columns);
    const top = bounds.top;
    const start = Math.max(0, Math.min(rows - 1, Math.floor(-top / pitch) - OVERSCAN_ROWS));
    const end = Math.min(
      rows,
      Math.max(start + 1, Math.ceil((innerHeight - top) / pitch) + OVERSCAN_ROWS),
    );
    const focusedRow = document.activeElement?.closest('.virtual-row');
    for (const [row, element] of mounted) {
      if ((row < start || row >= end) && element !== focusedRow && element !== dragRow)
        unmount(row, element);
    }
    for (let row = start; row < end; row++) if (!mounted.has(row)) mount(row);
  }
  function schedule() {
    if (records.length > SHELL_LIMIT && !frame) frame = requestAnimationFrame(layoutRows);
  }
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', () => {
    measuredWidth = -1;
    schedule();
  });
  new ResizeObserver(schedule).observe(root);
  // Only the visibility observer in cards.js requests a cover. Early input may need controls first.
  for (const event of ['focusin', 'pointerover', 'pointerdown']) {
    root.addEventListener(event, (e) => {
      const card = e.target.closest('.card');
      if (card) cards.activate(card);
    });
  }
  root.addEventListener('dragstart', (e) => {
    dragRow = e.target.closest('.virtual-row');
  });
  document.addEventListener('dragend', () => {
    dragRow = null;
    schedule();
  });
  root.addEventListener('focusout', schedule);

  function show(items, view) {
    cancelAnimationFrame(frame);
    frame = 0;
    cards.clear();
    mounted.clear();
    dragRow = null;
    columns = 0;
    pitch = 0;
    measuredWidth = -1;
    records = items;
    root.replaceChildren();
    root.className = view === 'list' ? 'results list' : 'results';
    if (items.length > SHELL_LIMIT) {
      root.classList.add('virtual');
      layoutRows();
    } else {
      root.style.removeProperty('height');
      appendCards(root, 0, items.length);
    }
  }
  return { show };
}
