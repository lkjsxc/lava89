// The signed first-party catalog is the entire sync allowlist. No artifact hash
// participates in the manifest key or d tag, and no third-party publisher can join it.
import { kv } from '../shared/storage.ts';
import type {
  nappletStorage,
  SharedItem,
  StorageCommand,
  StorageResult,
} from './napplet-storage.ts';
import type { AppletEvent, NappletManifest } from './protocol.ts';
import type { createRecordSync } from './record-sync.ts';

declare const __NAPPLET_BUNDLE__: Readonly<Record<string, { event: AppletEvent }>>;
const catalog = typeof __NAPPLET_BUNDLE__ === 'undefined' ? {} : __NAPPLET_BUNDLE__;
type ManifestKey = [kind: number, author: string, identifier: string];
type Builtin = { key: ManifestKey; tag: string };
type SharedRecord = { version: 1; manifest: ManifestKey; items: SharedItem[] };
const builtins: Builtin[] = Object.values(catalog).flatMap(({ event }) => {
  const identifier = event.tags.find(([name]) => name === 'd')?.[1];
  return event.kind === 35129 && identifier && /^[a-z0-9_-]{1,48}$/.test(identifier)
    ? [{ key: [event.kind, event.pubkey, identifier], tag: `lava89:napplet:${identifier}` }]
    : [];
});
// Owner, 2026-12-12 (Post 235542): Timer joined Clock. Its synced record stays registered to receive only (nothing
// here marks it changed, so it is never rewritten), and Clock adopts its "timer" value once per account after the
// launch read, as the key "timer.adopted", which the Clock napplet merges item by item and removes.
const adoptions = builtins.flatMap((into) =>
  into.key[2] === 'clock'
    ? [
        {
          into,
          from: { key: [35129, into.key[1], 'timer'], tag: 'lava89:napplet:timer' } as Builtin,
        },
      ]
    : [],
);
const ADOPTED = 'timer.adopted';
let launchRead: (() => Promise<void>) | undefined;
// Registry is fixed at startup, bounded by the release's catalog and the coordinator's 16 tags.
const sameKey = (left: unknown, right: ManifestKey): boolean =>
  Array.isArray(left) && left.length === 3 && right.every((part, i) => part === left[i]);
const builtin = (manifest: NappletManifest): Builtin | undefined =>
  builtins.find(({ key }) => sameKey([manifest.kind, manifest.author, manifest.identifier], key));
const storeKey = (entry: Builtin, account: string): string =>
  `napplet-shared:${account}:${JSON.stringify(entry.key)}`;
const migratedKey = (entry: Builtin): string =>
  `napplet-shared-migrated:${JSON.stringify(entry.key)}`;
const adoptedKey = (entry: Builtin, account: string): string =>
  `napplet-shared-adopted:${account}:${JSON.stringify(entry.key)}`;
const notify = new Map<string, (initial?: boolean) => void>(); // one callback per first-party manifest
const encoder = new TextEncoder();
function validItems(value: unknown): value is SharedItem[] {
  if (!Array.isArray(value) || value.length > 512) return false;
  const keys = new Set<string>();
  let bytes = 0;
  for (const item of value) {
    if (
      !Array.isArray(item) ||
      item.length !== 2 ||
      typeof item[0] !== 'string' ||
      typeof item[1] !== 'string' ||
      keys.has(item[0])
    )
      return false;
    keys.add(item[0]);
    bytes += encoder.encode(item[0]).length + encoder.encode(item[1]).length;
    if (bytes > 16 * 1024) return false;
  }
  return true;
}
const normalized = (entry: Builtin, items: SharedItem[]): SharedRecord => ({
  version: 1,
  manifest: entry.key,
  items: [...items].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
});
function parse(entry: Builtin, value: unknown): SharedRecord | undefined {
  const record = value as Partial<SharedRecord> | undefined;
  return record?.version === 1 && sameKey(record.manifest, entry.key) && validItems(record.items)
    ? normalized(entry, record.items)
    : undefined;
}
export function registerNappletSync(
  coordinator: ReturnType<typeof createRecordSync>,
  account: () => string,
): void {
  launchRead = coordinator.afterRead;
  for (const entry of [...builtins, ...adoptions.map(({ from }) => from)]) {
    const changed = coordinator.register(entry.tag, {
      snapshot: () => parse(entry, kv.get(storeKey(entry, account()))) ?? normalized(entry, []),
      apply(content) {
        const record = parse(entry, content);
        return !!record && kv.durably(storeKey(entry, account()), record);
      },
    });
    if (builtins.includes(entry)) notify.set(entry.tag, changed);
  }
}

// Waits for the launch read (bounded: 8 s, or the caller's close), then copies the retired record's value once.
async function adopt(
  entry: Builtin,
  owner: string,
  signal: AbortSignal,
): Promise<'closed' | 'quota' | undefined> {
  const job = adoptions.find(({ into }) => into === entry);
  if (!job || kv.get(adoptedKey(entry, owner))) return;
  let wait: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    launchRead?.(),
    new Promise((done) => {
      wait = setTimeout(done, 8_000);
      signal.addEventListener('abort', done, { once: true });
    }),
  ]);
  clearTimeout(wait);
  if (signal.aborted) return 'closed';
  if (kv.get(adoptedKey(entry, owner))) return;
  const value = parse(job.from, kv.get(storeKey(job.from, owner)))?.items.find(
    ([k]) => k === 'timer',
  )?.[1];
  if (value) {
    const key = storeKey(entry, owner);
    const items = [
      ...(parse(entry, kv.get(key))?.items ?? []).filter(([k]) => k !== ADOPTED),
      [ADOPTED, value],
    ];
    if (!validItems(items) || !kv.durably(key, normalized(entry, items as SharedItem[])))
      return 'quota';
    notify.get(entry.tag)?.();
  }
  return kv.durably(adoptedKey(entry, owner), true) ? undefined : 'quota';
}

export function builtinSharedStorage(
  manifest: NappletManifest,
  account: () => string,
  previous: ReturnType<typeof nappletStorage>,
) {
  const entry = builtin(manifest);
  if (!entry) return;
  return async (command: StorageCommand, signal: AbortSignal): Promise<StorageResult> => {
    const owner = account();
    const key = storeKey(entry, owner);
    const read = () => parse(entry, kv.get(key));
    if (signal.aborted) return { error: 'closed' };
    let current = read();
    // Import the pre-sync, device-local namespace only once, into the first
    // opening account (or visitor). A relay record received first takes precedence.
    if (!kv.get(migratedKey(entry))) {
      if (!current) {
        const result = await previous({ operation: 'snapshot', scope: 'shared' }, signal);
        if (result.error) return result;
        if (signal.aborted || account() !== owner) return { error: 'closed' };
        current = read();
        if (!current && !kv.get(migratedKey(entry)) && result.items?.length) {
          if (!validItems(result.items)) return { error: 'storage-quota' };
          current = normalized(entry, result.items);
          if (!kv.durably(key, current)) return { error: 'storage-quota' };
          notify.get(entry.tag)?.(true);
        }
      }
      if (!kv.durably(migratedKey(entry), true)) return { error: 'storage-quota' };
    }
    const adopted = await adopt(entry, owner, signal);
    if (adopted === 'quota') return { error: 'storage-quota' };
    if (adopted === 'closed' || account() !== owner) return { error: 'closed' };
    const items = (read() ?? current ?? normalized(entry, [])).items;
    if (command.operation === 'snapshot') return { items };
    if (command.operation === 'keys') return { keys: items.map(([k]) => k) };
    const at = items.findIndex(([k]) => k === command.key);
    if (command.operation === 'get') return { value: items[at]?.[1] ?? null };
    const next = items.filter(([k]) => k !== command.key);
    if (command.operation === 'set') next.push([command.key, command.value]);
    if (!validItems(next) || !kv.durably(key, normalized(entry, next)))
      return { error: 'storage-quota' };
    notify.get(entry.tag)?.();
    return {};
  };
}
