const limit = 20;
const storeName = 'creations';

function openDatabase() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('labs-studio', 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore(storeName, { keyPath: 'id', autoIncrement: true });
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}

async function transaction(mode, run) {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const request = run(tx.objectStore(storeName));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export function remember(item) {
  return transaction('readwrite', store => {
    const added = store.add(item);
    const ids = store.getAllKeys();
    ids.onsuccess = () => {
      for (const id of ids.result.slice(0, -limit)) store.delete(id);
    };
    return added;
  });
}

export async function loadHistory() {
  const entries = await transaction('readonly', store => store.getAll());
  return entries.reverse();
}

export function forget(id) {
  return transaction('readwrite', store => store.delete(id));
}
