// Separate from the event store. One record owns each executable and one owns its state.
import { APPLET_MAX_BYTES, isWasm } from '../applets/abi.ts';

export type InstalledApplet = { id: string; name: string; file: Blob };
const TABLE = 'executables';
const VALUES = 'values';
const QUOTA = 16 * 1024;
const encoder = new TextEncoder();
const MAX_INSTALLED = 16;
let db: Promise<IDBDatabase> | undefined;

function database(): Promise<IDBDatabase> {
  db ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('lkjstr-applets', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(TABLE, { keyPath: 'id' });
      request.result.createObjectStore(VALUES);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch((error: unknown) => {
    db = undefined;
    throw error;
  });
  return db;
}

async function read<T>(run: (store: IDBObjectStore) => IDBRequest<T>, name = TABLE): Promise<T> {
  const connection = await database();
  return new Promise((resolve, reject) => {
    const request = run(connection.transaction(name).objectStore(name));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

let installed: InstalledApplet[] = []; // Bound by the executable store limit.
const listeners = new Set<() => void>(); // One per mounted launcher or tab-search popover.
let channel: BroadcastChannel | undefined;
let load: Promise<void> | undefined;

function refresh(): Promise<void> {
  load = read((store) => store.getAll(undefined, MAX_INSTALLED))
    .then((records) => {
      installed = records;
      for (const listener of listeners) listener();
    })
    .catch(() => {
      load = undefined;
    });
  return load;
}

function changed(): void {
  channel?.postMessage('changed');
  void refresh();
}

export const installedApplets = (): readonly InstalledApplet[] => installed;

export function watchAppletFiles(listener: () => void): () => void {
  listeners.add(listener);
  if (!channel && typeof BroadcastChannel === 'function') {
    channel = new BroadcastChannel('lkjstr-applets');
    channel.onmessage = () => void refresh();
  }
  void (load ?? refresh());
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      channel?.close();
      channel = undefined;
      load = undefined;
    }
  };
}

export const installedApplet = (id: string): Promise<InstalledApplet | undefined> =>
  read((store) => store.get(id));

export async function installApplet(file: File): Promise<InstalledApplet | undefined> {
  if (file.size < 8 || file.size > APPLET_MAX_BYTES || !/\.wasm$/i.test(file.name)) return;
  const bytes = await file.arrayBuffer();
  if (!isWasm(new Uint8Array(bytes))) return;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const id = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const name =
    file.name
      .replace(/\.wasm$/i, '')
      .trim()
      .slice(0, 120) || id.slice(0, 12);
  const record = { id, name, file };
  const connection = await database();
  await new Promise<void>((resolve, reject) => {
    const transaction = connection.transaction(TABLE, 'readwrite');
    const store = transaction.objectStore(TABLE);
    const previous = store.get(id);
    previous.onsuccess = () => {
      if (previous.result) return;
      const count = store.count();
      count.onsuccess = () => {
        if (count.result < MAX_INSTALLED) store.add(record);
        else transaction.abort();
      };
    };
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
  changed();
  return (await installedApplet(id)) ?? record;
}

export async function removeApplet(id: string): Promise<void> {
  const connection = await database();
  await new Promise<void>((resolve, reject) => {
    const transaction = connection.transaction([TABLE, VALUES], 'readwrite');
    transaction.objectStore(TABLE).delete(id);
    transaction.objectStore(VALUES).delete(id);
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
  changed();
}

// All writers for an applet share one transaction, including uninstall in a different browser tab.
export async function appletStorage(
  id: string,
  key: string,
  value?: unknown,
): Promise<{ ok: boolean; value?: unknown; error?: string }> {
  const connection = await database();
  if (value === undefined) {
    const stored = await read((store) => store.get(id), VALUES);
    const values = new Map(Object.entries(stored ?? {}));
    return { ok: true, value: values.get(key) ?? null };
  }
  return new Promise((resolve, reject) => {
    let error: string | undefined;
    const tx = connection.transaction([TABLE, VALUES], 'readwrite');
    const table = tx.objectStore(VALUES);
    const save = (): void => {
      const previous = table.get(id);
      previous.onsuccess = () => {
        const values = new Map(Object.entries(previous.result ?? {}));
        if (value === null) values.delete(key);
        else values.set(key, value);
        const next = Object.fromEntries(values);
        if (encoder.encode(JSON.stringify(next)).length > QUOTA) error = 'storage-quota';
        else if (!values.size) table.delete(id);
        else table.put(next, id);
      };
    };
    if (id === 'tag-board' || id === 'daily-note' || id === 'clock') save();
    else {
      const file = tx.objectStore(TABLE).getKey(id);
      file.onsuccess = () => {
        if (file.result === undefined) error = 'not-installed';
        else save();
      };
    }
    tx.oncomplete = () => resolve(error ? { ok: false, error } : { ok: true });
    tx.onabort = () => reject(tx.error);
  });
}
