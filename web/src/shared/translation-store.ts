export const modelCacheName = 'lava89-bergamot';
const models = 'models';
const digestIndex = 'digest';

type Entry = { key: string; digest: string; bytes: ArrayBuffer };

export type ModelStore = {
  has(key: string, digest: string): Promise<boolean>;
  get(key: string, digest: string): Promise<ArrayBuffer | undefined>;
  put(key: string, digest: string, bytes: ArrayBuffer): Promise<void>;
  delete(key: string): Promise<void>;
};

/** A committed IndexedDB transaction survives termination of the inference Worker in WebKit. */
export async function openModelStore() {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(modelCacheName, 1);
    request.onupgradeneeded = () => {
      request.result
        .createObjectStore(models, { keyPath: 'key' })
        .createIndex(digestIndex, ['key', 'digest'], { unique: true });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  function run<T>(
    mode: IDBTransactionMode,
    action: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(models, mode);
      const request = action(tx.objectStore(models));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  }

  const cache: ModelStore = {
    // getKey reads the index entry without loading the model payload.
    has: async (key, digest) =>
      (await run('readonly', (store) => store.index(digestIndex).getKey([key, digest]))) !==
      undefined,
    get: async (key, digest) => {
      const entry: Entry | undefined = await run('readonly', (store) =>
        store.index(digestIndex).get([key, digest]),
      );
      return entry?.bytes;
    },
    put: async (key, digest, bytes) => {
      await run('readwrite', (store) => store.put({ key, digest, bytes } satisfies Entry));
    },
    delete: async (key) => {
      await run('readwrite', (store) => store.delete(key));
    },
  };
  return {
    cache,
    clear: () => run('readwrite', (store) => store.clear()),
    close: () => db.close(),
  };
}
