import { $, t, button, make, label, folderName, folderPath } from '../../shared/ui.js';

export function renderNavigation({ tree, captures, scope, expanded, navigate }) {
  const links = $('#library-links');
  links.replaceChildren();
  for (const [id, key, glyph, n] of [
    ['all', 'allBookmarks', 'library', tree.items.length],
    ['captures', 'screenshots', 'camera', captures.size],
  ]) {
    const el = button('nav-item', glyph, t(key));
    el.append(make('span', 'count', String(n)));
    if (scope === id) {
      el.classList.add('active');
      el.setAttribute('aria-current', 'page');
    }
    el.onclick = () => navigate(id);
    links.append(el);
  }
  function branch(folder) {
    const wrapper = make('div'),
      row = make('div', 'folder-row');
    if (!folder.managed) row.dataset.folderId = folder.id;
    const children = (folder.children || []).filter((child) => child.url === undefined);
    if (children.length) {
      const twist = button('twist', 'chevron');
      twist.setAttribute('aria-expanded', String(expanded.has(folder.id)));
      label(twist, t(expanded.has(folder.id) ? 'collapse' : 'expand', folderName(folder)));
      twist.onclick = () => {
        if (expanded.has(folder.id)) expanded.delete(folder.id);
        else expanded.add(folder.id);
        renderNavigation({ tree, captures, scope, expanded, navigate });
        document.getElementById('toggle-' + folder.id)?.focus();
      };
      twist.id = 'toggle-' + folder.id;
      row.append(twist);
    } else row.append(make('span', 'twist-space'));
    const el = button('folder-button', 'folder');
    el.title = folderPath(folder, tree);
    el.append(
      make('span', 'folder-title', folderName(folder)),
      make('span', 'count', String(folder.count)),
    );
    if (scope === folder.id) {
      row.classList.add('active');
      el.setAttribute('aria-current', 'page');
    }
    el.onclick = () => navigate(folder.id);
    row.append(el);
    wrapper.append(row);
    if (children.length && expanded.has(folder.id)) {
      const group = make('div', 'subtree');
      group.append(...children.map((child) => branch(tree.byId.get(child.id))));
      wrapper.append(group);
    }
    return wrapper;
  }
  $('#tree').replaceChildren(...tree.folders.filter((f) => !f.ancestors.length).map(branch));
}
