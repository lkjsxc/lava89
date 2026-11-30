// Read an old built-in's stored values without changing or creating its database.
export function legacyAppletValues(id: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let absent = false;
    const opening = indexedDB.open('lkjstr-applets');
    opening.onupgradeneeded = () => {
      absent = true;
      opening.transaction?.abort();
    };
    opening.onerror = () => {
      if (absent) resolve(undefined);
      else reject(opening.error);
    };
    opening.onsuccess = () => {
      const db = opening.result;
      if (!db.objectStoreNames.contains('values')) {
        db.close();
        resolve(undefined);
        return;
      }
      const tx = db.transaction('values');
      const read = tx.objectStore('values').get(id);
      tx.oncomplete = () => {
        db.close();
        resolve(read.result);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}
