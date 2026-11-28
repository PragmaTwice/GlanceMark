import { originPattern } from '../shared/model.js';

const prefix = 'coverSession:';
const writes = new Map();

export async function getSession(origin) {
  const key = prefix + origin;
  return (await chrome.storage.local.get(key))[key];
}

export async function allSessions() {
  return Object.entries(await chrome.storage.local.get(null))
    .filter(([key]) => key.startsWith(prefix))
    .map(([, session]) => session);
}

// The worker owns these settings. Serialize read/modify/write so an old fetch cannot
// pause a new session or restore one that the user has just disabled.
export function changeSession(origin, transform) {
  const task = (writes.get(origin) || Promise.resolve())
    .catch(() => {})
    .then(async () => {
      const current = await getSession(origin);
      const next = await transform(current);
      if (next !== current) {
        if (next) await chrome.storage.local.set({ [prefix + origin]: next });
        else await chrome.storage.local.remove(prefix + origin);
      }
      return next;
    });
  writes.set(origin, task);
  return task.finally(() => {
    if (writes.get(origin) === task) writes.delete(origin);
  });
}

export function setSession(origin, enabled) {
  return changeSession(origin, async (current) => {
    if (!enabled) return undefined;
    if (!(await chrome.permissions.contains({ origins: [originPattern(origin)] })))
      throw new Error('Site access required');
    return current || { origin, run: crypto.randomUUID(), phase: 'filling' };
  });
}

export async function forgetRevokedSessions() {
  for (const { origin } of await allSessions()) {
    await changeSession(origin, async (current) =>
      (await chrome.permissions.contains({ origins: [originPattern(origin)] }))
        ? current
        : undefined,
    );
  }
}
