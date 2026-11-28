// IDs are supplied in visual order. Chrome indexes the destination before removing the source.
export async function moveBookmarks(ids, { parentId, anchorId, after }, api = chrome.bookmarks) {
  let completed = 0;
  try {
    const [folder] = await api.get(parentId);
    const sources = await api.get(ids);
    if (
      folder.url !== undefined ||
      folder.unmodifiable ||
      !folder.parentId ||
      sources.length !== ids.length ||
      sources.some((node) => !node.url || node.unmodifiable) ||
      (anchorId && (ids.includes(anchorId) || sources.some((node) => node.parentId !== parentId)))
    ) {
      return { ok: false, completed };
    }
    if (!anchorId && sources.every((node) => node.parentId === parentId)) {
      return { ok: true, completed: ids.length };
    }
    // Build outward from the anchor. Its current index includes folders and filtered-out siblings.
    const order = anchorId && !after ? [...ids].reverse() : ids;
    for (const id of order) {
      const placement = { parentId };
      if (anchorId) {
        const pair = await api.get([id, anchorId]);
        const anchor = pair.find((node) => node.id === anchorId);
        if (!anchor || pair.length !== 2 || pair.some((node) => node.parentId !== parentId)) {
          return { ok: false, completed };
        }
        placement.index = anchor.index + (after ? 1 : 0);
      }
      await api.move(id, placement);
      completed++;
      if (anchorId) anchorId = id;
    }
    return { ok: true, completed };
  } catch {
    // Native bookmark moves commit individually. The caller refreshes from Chrome on either result.
    return { ok: false, completed };
  }
}
