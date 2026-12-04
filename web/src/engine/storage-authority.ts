// One stable origin-wide authority, shared with the Worker across asset versions.
export const STORAGE_AUTHORITY = 'lava89-storage-authority-v1';
export const STORAGE_MARKER = 'storage-authority-migrated-v1';
const CHANNEL = 'lava89-storage-reload-v1';

export function storageMoved(): void {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage('reload');
  channel.close();
  // BroadcastChannel excludes the sending object, not other objects in this page.
}

export function watchStorageMoved(notice: () => void): void {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(CHANNEL);
  let shown = false;
  channel.onmessage = (event) => {
    if (event.data !== 'reload' || shown) return;
    shown = true;
    notice();
  };
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) channel.close();
  });
}

// Do not create the old main database from a napplet-only session.
// All stores share this one durable cut-over marker under STORAGE_AUTHORITY.
export function storageMigrated(): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('lkjstr-wasm');
    let absent = false;
    let expired = false;
    const timer = setTimeout(() => {
      expired = true;
      reject(new Error('storage authority unavailable'));
    }, 15_000);
    request.onupgradeneeded = () => {
      absent = true;
      request.transaction?.abort();
    };
    request.onerror = () => {
      clearTimeout(timer);
      if (absent) resolve(false);
      else reject(request.error);
    };
    request.onsuccess = () => {
      const db = request.result;
      if (expired) {
        db.close();
        return;
      }
      try {
        const tx = db.transaction('kv');
        const read = tx.objectStore('kv').count(STORAGE_MARKER);
        tx.oncomplete = () => {
          clearTimeout(timer);
          db.close();
          resolve(read.result !== 0);
        };
        tx.onabort = () => {
          clearTimeout(timer);
          db.close();
          reject(tx.error);
        };
      } catch (error) {
        clearTimeout(timer);
        db.close();
        reject(error);
      }
    };
  });
}

// Synchronous UI persistence cannot take an asynchronous lock per call without
// changing its durability contract. Hold a shared lease for the document's
// lifetime. The migration must try the exclusive lock without queuing behind
// a live old page; a later open retries after that page is closed.
export function pageStorageLease(): Promise<boolean> {
  if (!navigator.locks) return Promise.resolve(false);
  return new Promise((resolve) => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
      resolve(false);
    }, 15_000);
    void navigator.locks
      .request(STORAGE_AUTHORITY, { mode: 'shared', signal: controller.signal }, async () => {
        try {
          if (await storageMigrated()) {
            storageMoved();
            resolve(false);
            return;
          }
          if (controller.signal.aborted) return;
          clearTimeout(timer);
          resolve(true);
          // The browser releases this lease when the document is destroyed.
          // A bfcache document must retain it while its synchronous UI may resume.
          await new Promise<void>(() => {});
        } catch {
          resolve(false);
        } finally {
          clearTimeout(timer);
        }
      })
      .catch(() => {
        clearTimeout(timer);
        resolve(false);
      });
  });
}
