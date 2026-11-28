let connection;
function database() {
  if (!connection)
    connection = new Promise((resolve, reject) => {
      const open = indexedDB.open('glancemark', 1);
      open.onupgradeneeded = () => {
        const covers = open.result.createObjectStore('covers', { keyPath: 'id' });
        covers.createIndex('kind', 'kind');
      };
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => {
        connection = undefined;
        reject(open.error);
      };
    });
  return connection;
}

async function withStore(mode, operation) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('covers', mode);
    const request = operation(tx.objectStore('covers'));
    tx.oncomplete = () => resolve(request?.result);
    tx.onabort = () => reject(tx.error || new Error('Database transaction aborted'));
  });
}

export const getCover = (id) => withStore('readonly', (store) => store.get(id));
export const capturedIds = () =>
  withStore('readonly', (store) => store.index('kind').getAllKeys('capture'));

export function writeCover(record) {
  return withStore('readwrite', (store) => {
    const get = store.get(record.id);
    get.onsuccess = () => {
      const old = get.result;
      if (record.kind !== 'capture' && old?.url === record.url && old.kind === 'capture') return;
      store.put(record);
    };
  });
}

export function discardCover(id, predicate = () => true) {
  return withStore('readwrite', (store) => {
    const get = store.get(id);
    get.onsuccess = () => {
      if (get.result && predicate(get.result)) store.delete(id);
    };
  });
}

export function discardTree(node) {
  return withStore('readwrite', (store) => {
    function remove(item) {
      store.delete(item.id);
      for (const child of item.children || []) remove(child);
    }
    remove(node);
  });
}
