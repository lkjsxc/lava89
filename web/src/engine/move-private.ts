// Look only at keys, not account values. If storage cannot be checked, require the
// same explicit recovery/confirmation as when signing material is present.
export function hasPrivateWorkspace(factory: IDBFactory = indexedDB): Promise<boolean> {
  return new Promise((resolve) => {
    let finished = false;
    const finish = (result: boolean): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => finish(true), 2500);
    try {
      const request = factory.open('lkjstr-wasm');
      request.onupgradeneeded = () => {
        request.transaction?.abort(); // no database existed; do not create one
        finish(false);
      };
      request.onerror = () => finish(true);
      request.onblocked = () => finish(true);
      request.onsuccess = () => {
        const db = request.result;
        if (finished) {
          db.close();
          return;
        }
        try {
          const tx = db.transaction('kv');
          const store = tx.objectStore('kv');
          const account = store.count('engine-accounts');
          const wallet = store.count('wallet-sealing-key-v1');
          const dm = store.count(IDBKeyRange.bound('dm-drafts-v1:', 'dm-drafts-v1:\uffff'));
          const outbox = store.count(IDBKeyRange.bound('note-outbox:', 'note-outbox:\uffff'));
          tx.oncomplete = () => {
            db.close();
            finish(!!(account.result || wallet.result || dm.result || outbox.result));
          };
          tx.onabort = () => {
            db.close();
            finish(true);
          };
        } catch {
          db.close();
          finish(true);
        }
      };
    } catch {
      finish(true);
    }
  });
}
