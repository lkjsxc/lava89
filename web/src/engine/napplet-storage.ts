import { legacyAppletValues } from './napplet-legacy.ts';
import type { NappletManifest } from './protocol.ts';
import { STORAGE_AUTHORITY, storageMigrated, storageMoved } from './storage-authority.ts';

type Scope = 'shared' | 'instance';
export type StorageCommand =
  | { operation: 'get' | 'remove'; scope: Scope; key: string }
  | { operation: 'set'; scope: Scope; key: string; value: string }
  | { operation: 'keys'; scope: Scope }
  | { operation: 'snapshot'; scope: Scope };
export type SharedItem = [key: string, value: string];
export type StorageResult = {
  value?: string | null;
  keys?: string[];
  items?: SharedItem[];
  error?: string;
};
type Command = StorageCommand;
type Result = StorageResult;
type Item = [scope: string, key: string, value: string];
type Record = { items: Item[] };
type Migration = { previousValues(): Promise<unknown> };
type Revision = { namespace: string; createdAt: number; event: string };
type Legacy = Item[] | 'unavailable';

const TABLE = 'napplets';
const BUILTINS = 'builtins';
const QUOTA = 16 * 1024;
const NAMESPACES = 256;
const MAX_ITEMS = 512;
const encoder = new TextEncoder();
let database: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('lkjstr-napplets', 2);
    let expired = false;
    const timer = setTimeout(() => {
      expired = true;
      reject(new Error('storage open timed out'));
    }, 15_000);
    request.onupgradeneeded = ({ oldVersion }) => {
      if (expired) {
        request.transaction?.abort();
        return;
      }
      if (!oldVersion) request.result.createObjectStore(TABLE);
      request.result.createObjectStore(BUILTINS);
    };
    request.onsuccess = () => {
      clearTimeout(timer);
      const db = request.result;
      if (expired) {
        db.close();
        return;
      }
      db.onversionchange = () => {
        db.close();
        database = undefined;
      };
      resolve(db);
    };
    request.onerror = () => {
      clearTimeout(timer);
      reject(request.error);
    };
  }).catch((error: unknown) => {
    database = undefined;
    throw error;
  });
  return database;
}

export function nappletStorage(manifest: NappletManifest, instance: string, migration?: Migration) {
  const key =
    manifest.kind === 5129
      ? [manifest.kind, manifest.id]
      : [manifest.kind, manifest.author, manifest.identifier];
  const namespace = (hash: string): string => JSON.stringify([...key, hash]);
  const id = namespace(manifest.hash);
  let legacy: Promise<Legacy> | undefined;
  let checkedMigration = false;
  return async (command: Command, signal: AbortSignal): Promise<Result> => {
    if (migration && !checkedMigration) {
      legacy ??= migration
        .previousValues()
        .then(migrateItems)
        .catch(() => {
          legacy = undefined;
          return 'unavailable';
        });
    }
    try {
      const previous = await legacy;
      const result = await navigator.locks.request(
        STORAGE_AUTHORITY,
        { signal, mode: 'shared' },
        async () => {
          if (signal.aborted) return { error: 'closed' };
          if (await storageMigrated()) {
            storageMoved();
            return { error: 'storage-unavailable' };
          }
          const db = await open();
          if (signal.aborted) return { error: 'closed' };
          return transact(
            db,
            id,
            command,
            instance,
            previous,
            migration
              ? {
                  key: JSON.stringify(key),
                  revision: { namespace: id, createdAt: manifest.createdAt, event: manifest.id },
                }
              : undefined,
          );
        },
      );
      if (!result.error) checkedMigration = true;
      return result;
    } catch {
      return { error: 'storage-unavailable' };
    }
  };
}

// Reads a first-party napplet's newest device-local shared values without writing anything: the namespace of the
// revision that last stored here, or, when it never stored here, the older lkjstr-applets values. Used once to hand a
// retired napplet's data to its successor; the old namespace stays as it is.
export async function builtinLocalShared(
  key: [kind: number, author: string, identifier: string],
  signal: AbortSignal,
): Promise<SharedItem[] | 'unavailable'> {
  try {
    const items = await navigator.locks.request(
      STORAGE_AUTHORITY,
      { signal, mode: 'shared' },
      async (): Promise<Item[] | 'unavailable' | undefined> => {
        if (await storageMigrated()) return 'unavailable';
        const db = await open();
        return new Promise((resolve, reject) => {
          const tx = db.transaction([TABLE, BUILTINS]);
          let found: Item[] | undefined;
          const latest = tx.objectStore(BUILTINS).get(JSON.stringify(key));
          latest.onsuccess = () => {
            const prior: Revision | undefined = latest.result;
            if (!prior) return;
            const saved = tx.objectStore(TABLE).get(prior.namespace);
            saved.onsuccess = () => {
              found = (saved.result as Record | undefined)?.items ?? [];
            };
          };
          tx.oncomplete = () => resolve(found);
          tx.onabort = () => reject(tx.error);
        });
      },
    );
    if (items === 'unavailable') return items;
    const shared = items ?? migrateItems(await legacyAppletValues(key[2]));
    return shared.filter(([space]) => space === '').map(([, k, value]) => [k, value]);
  } catch {
    return 'unavailable';
  }
}

function transact(
  db: IDBDatabase,
  id: string,
  command: Command,
  instance: string,
  previous: Legacy | undefined,
  migration: { key: string; revision: Revision } | undefined,
): Promise<Result> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(migration ? [TABLE, BUILTINS] : TABLE, 'readwrite');
    const table = tx.objectStore(TABLE);
    const builtins = migration ? tx.objectStore(BUILTINS) : undefined;
    let result: Result = {};
    let updateRevision = false;
    const current = table.get(id);
    current.onsuccess = () => {
      const record: Record | undefined = current.result;
      if (record) return apply(record.items, false);
      if (!migration || !builtins) return apply([], true);
      const latest = builtins.get(migration.key);
      latest.onsuccess = () => {
        const prior: Revision | undefined = latest.result;
        const next = migration.revision;
        updateRevision =
          !prior ||
          next.createdAt > prior.createdAt ||
          (next.createdAt === prior.createdAt && next.event < prior.event);
        if (!prior) {
          if (previous === 'unavailable') {
            result = { error: 'storage-unavailable' };
            return;
          }
          return apply(previous ?? [], true);
        }
        if (!updateRevision) return apply([], true);
        const earlier = table.get(prior.namespace);
        earlier.onsuccess = () => {
          const saved: Record | undefined = earlier.result;
          apply(saved?.items ?? [], true);
        };
      };
    };
    function apply(raw: Item[], first: boolean): void {
      const { scope, operation } = command;
      const owner = scope === 'instance' ? instance : '';
      const at =
        operation === 'keys' || operation === 'snapshot'
          ? -1
          : raw.findIndex(([space, key]) => space === owner && key === command.key);
      if (operation === 'get') result = { value: raw[at]?.[2] ?? null };
      if (operation === 'snapshot')
        result = {
          items: raw.filter(([space]) => space === owner).map(([, key, value]) => [key, value]),
        };
      if (operation === 'keys')
        result = { keys: raw.filter(([space]) => space === owner).map(([, key]) => key) };
      let items = raw;
      if (operation === 'set' || operation === 'remove') {
        items = raw.slice();
        if (at >= 0) items.splice(at, 1);
        if (operation === 'set') items.push([owner, command.key, command.value]);
      }
      if (!first) {
        if (items !== raw) save(items);
      } else if (items.length || updateRevision) {
        const count = table.count();
        count.onsuccess = () => {
          if (count.result >= NAMESPACES) result = { error: 'storage-quota' };
          else save(items);
        };
      }
    }
    function save(items: Item[]): void {
      const bytes = items.reduce(
        (sum, [scope, key, value]) =>
          sum +
          encoder.encode(scope).length +
          encoder.encode(key).length +
          encoder.encode(value).length,
        0,
      );
      if (items.length > MAX_ITEMS || bytes > QUOTA) result = { error: 'storage-quota' };
      else {
        table.put({ items } satisfies Record, id);
        if (updateRevision && migration) builtins?.put(migration.revision, migration.key);
      }
    }
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error);
  });
}

function migrateItems(value: unknown): Item[] {
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).map(([key, entry]) => [
    '',
    key,
    typeof entry === 'string' ? entry : JSON.stringify(entry),
  ]);
}
