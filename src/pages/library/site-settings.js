import { originPattern } from '../../shared/model.js';
import { $, t, request } from '../../shared/ui.js';

export function createSiteSettings(onChanged, toast) {
  const dialog = $('#site-settings'),
    checkbox = $('#use-session'),
    save = $('#site-save'),
    error = $('#site-error');
  let origin, granted, paused;

  function updateAction() {
    save.textContent = t(
      paused && checkbox.checked ? 'resumeCovers' : granted ? 'save' : 'getCover',
    );
  }
  checkbox.onchange = updateAction;
  function busy(value) {
    for (const control of dialog.querySelectorAll('button,input')) control.disabled = value;
  }
  dialog.addEventListener('cancel', (event) => {
    if (save.disabled) event.preventDefault();
  });
  $('#site-form').onsubmit = async (event) => {
    event.preventDefault();
    busy(true);
    error.hidden = true;
    try {
      if (!granted && !(await chrome.permissions.request({ origins: [originPattern(origin)] })))
        throw new Error(t('permissionDenied'));
      if (paused && checkbox.checked) {
        const state = await request({ type: 'resumeSite', origin });
        if (state.retryAt > Date.now()) throw new Error(t('siteRateLimited'));
      } else await request({ type: 'setSiteSession', origin, enabled: checkbox.checked });
      dialog.close();
      onChanged();
    } catch (err) {
      error.textContent = err.message || t('error');
      error.hidden = false;
    } finally {
      busy(false);
    }
  };
  return async function openSiteSettings(url) {
    if (dialog.open) return;
    try {
      origin = new URL(url).origin;
      $('#site-origin').textContent = origin;
      $('#site-paused').hidden = true;
      error.hidden = true;
      checkbox.checked = false;
      busy(true);
      dialog.showModal();
      const [session, hasAccess] = await Promise.all([
        request({ type: 'getSiteSession', origin }),
        chrome.permissions.contains({ origins: [originPattern(origin)] }),
      ]);
      granted = hasAccess;
      paused = session.phase === 'paused';
      checkbox.checked = session.enabled;
      $('#site-paused').textContent = t(
        session.retryAt > Date.now() ? 'siteRateLimited' : 'sitePausedHint',
      );
      $('#site-paused').hidden = !paused;
      updateAction();
      busy(false);
      checkbox.focus();
    } catch {
      busy(false);
      dialog.close();
      toast(t('error'));
    }
  };
}
