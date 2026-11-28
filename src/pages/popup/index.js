import { webUrl, siteName, indexTree, defaultFolder } from '../../shared/model.js';
import { $, t, localize, folderPath, folderOptions, request } from '../../shared/ui.js';

let tab, matches;
function message(text, error = false) {
  $('#pop-message').textContent = text;
  $('#pop-message').classList.toggle('error', error);
}
async function init() {
  localize();
  $('#open-library').onclick = async () => {
    await chrome.tabs.create({ url: chrome.runtime.getURL('pages/library/index.html') });
    window.close();
  };
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !webUrl(tab.url)) {
    message(t('unsupportedPage'));
    return;
  }
  const [root] = await chrome.bookmarks.getTree();
  const tree = indexTree(root);
  matches = tree.items.filter((node) => node.url === tab.url);
  $('#page-title').textContent = tab.title || tab.url;
  $('#page-domain').textContent = siteName(tab.url);
  $('#description').textContent = t(
    matches.length ? 'captureDescription' : 'newCaptureDescription',
  );
  const pick = $('#choice');
  if (matches.length) {
    for (const item of matches) {
      const folder = tree.byId.get(item.parentId);
      pick.add(
        new Option(
          (folder ? folderPath(folder, tree) + ' / ' : '') + (item.title || t('noTitle')),
          item.id,
        ),
      );
    }
    $('#choice-field').hidden = matches.length === 1;
    $('#choice-label').textContent = t('chooseBookmark');
  } else {
    folderOptions(pick, tree, defaultFolder(tree.folders));
    $('#choice-label').textContent = t('folder');
  }
  const action = matches.length ? 'useView' : 'saveAndCapture';
  $('#capture span').textContent = t(action);
  $('#capture').setAttribute('aria-label', t(action));
  $('#capture').title = t(action);
  $('#capture').onclick = async () => {
    $('#capture').disabled = true;
    message(t('saving'));
    try {
      await request({
        type: 'capture',
        tabId: tab.id,
        windowId: tab.windowId,
        url: tab.url,
        bookmarkId: matches.length ? pick.value : null,
        parentId: matches.length ? null : pick.value,
      });
      $('#page-block').hidden = true;
      message(t('captureSaved'));
    } catch (error) {
      message(error.message || t('captureFailed'), true);
    } finally {
      $('#capture').disabled = false;
    }
  };
  $('#page-block').hidden = false;
}
init().catch(() => message(t('error'), true));
