export const $ = (selector) => document.querySelector(selector);
export const t = (key, ...args) => chrome.i18n.getMessage(key, args.map(String));
export const countText = (n, kind) =>
  t(kind + (n === 1 ? 'One' : 'Many'), n.toLocaleString(chrome.i18n.getUILanguage()));

export function localize() {
  document.documentElement.lang = t('localeTag');
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-label]')) label(el, t(el.dataset.label));
  for (const el of document.querySelectorAll('[data-placeholder]'))
    el.placeholder = t(el.dataset.placeholder);
}
export function label(el, value) {
  el.setAttribute('aria-label', value);
  el.title = value;
}

export function make(tag, cls, value) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (value !== undefined) el.textContent = value;
  return el;
}
export function icon(name, cls = '') {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg'),
    use = document.createElementNS(ns, 'use');
  svg.setAttribute('class', 'icon ' + cls);
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', '/assets/icons.svg#' + name);
  svg.append(use);
  return svg;
}
export function button(cls, name, text) {
  const el = make('button', cls);
  el.type = 'button';
  if (name) el.append(icon(name));
  if (text) el.append(make('span', '', text));
  return el;
}
export function folderName(folder) {
  return (
    folder.title ||
    t(
      { bookmarksBar: 'folderBar', other: 'otherFolder', mobile: 'mobileFolder' }[
        folder.folderType
      ] || 'noFolderTitle',
    )
  );
}
export function folderPath(folder, tree) {
  return [...folder.ancestors.map((id) => tree.byId.get(id)), folder].map(folderName).join(' / ');
}
export function folderOptions(select, tree, currentId) {
  select.replaceChildren();
  for (const folder of tree.folders.filter((f) => !f.managed))
    select.add(new Option(folderPath(folder, tree), folder.id));
  if (currentId) select.value = currentId;
}
export async function request(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response || response.error) throw new Error(t(response?.error || 'error'));
  return response;
}
