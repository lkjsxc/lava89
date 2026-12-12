// The signed first-party catalog is the entire sync allowlist. No artifact hash
// participates in the manifest key or d tag, and no third-party publisher can join it.
import { kv } from '../shared/storage.ts';
import type {
  nappletStorage as NappletStorage,
  SharedItem,
  StorageCommand,
  StorageResult,
} from './napplet-storage.ts';
import { builtinLocalShared } from './napplet-storage.ts';
import type { AppletEvent, NappletManifest } from './protocol.ts';
import type { createRecordSync } from './record-sync.ts';
import { load, newer } from './record-sync-meta.ts';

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
// Owner, 2026-12-12 (Post 235542): Timer joined Clock. The retired record stays registered
// to receive only. Clock merges each handover item by item and removes "timer.adopted".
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
type Coordinator = ReturnType<typeof createRecordSync>;
let sync: Coordinator | undefined;
let waited: number | undefined;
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
const notify = new Map<string, ReturnType<Coordinator['register']>>(); // one callback per first-party manifest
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
export function registerNappletSync(coordinator: Coordinator, account: () => string): void {
  sync = coordinator;
  waited = undefined;
  for (const entry of [...builtins, ...adoptions.map(({ from }) => from)]) {
    // A pre-retirement pending edit can still be restored, but must never be published.
    const receiveOnly = !builtins.includes(entry);
    const changed = coordinator.register(entry.tag, {
      receiveOnly: receiveOnly ? (content) => !!parse(entry, content) : undefined,
      snapshot: () => parse(entry, kv.get(storeKey(entry, account()))) ?? normalized(entry, []),
      apply(content) {
        const record = parse(entry, content);
        return !!record && kv.durably(storeKey(entry, account()), record);
      },
    });
    if (!receiveOnly) notify.set(entry.tag, changed);
  }
}

// Merges two saved Timer values the way Clock merges copies: per item id the newer update stamp u wins (a removal
// wins a tie), and the newer sound choice. A value Clock could not read gives way to the other.
type TimerItem = { id: string; u: number; del?: unknown };
type TimerValue = { v: 1; snd?: [number, number]; timers?: TimerItem[]; alarms?: TimerItem[] };
function timerValue(raw: string | undefined): TimerValue | undefined {
  try {
    const value = raw === undefined ? undefined : JSON.parse(raw);
    return value?.v === 1 ? value : undefined;
  } catch {
    return undefined;
  }
}
function mergeTimer(left: string | undefined, right: string | undefined): string | undefined {
  const a = timerValue(left);
  const b = timerValue(right);
  if (!a || !b) return a ? left : b ? right : (left ?? right);
  const list = (x: unknown, y: unknown): TimerItem[] => {
    const items = new Map<string, TimerItem>();
    for (const item of [x, y].flatMap((l) => (Array.isArray(l) ? l : []))) {
      if (typeof item?.id !== 'string' || !Number.isFinite(item.u)) continue;
      const seen = items.get(item.id);
      if (!seen || item.u > seen.u || (item.u === seen.u && item.del && !seen.del))
        items.set(item.id, item);
    }
    return [...items.values()].sort((p, q) => p.u - q.u);
  };
  const stamp = (value: TimerValue) => (Number.isFinite(value.snd?.[1]) ? value.snd![1] : -1);
  return JSON.stringify({
    ...a,
    snd: stamp(b) > stamp(a) ? b.snd : (a.snd ?? b.snd),
    timers: list(a.timers, b.timers),
    alarms: list(a.alarms, b.alarms),
  });
}

// A pending edit from before retirement remains the restored local record. The
// validated signed base can contain newer items that the pending edit never saw.
function retainedTimer(entry: Builtin, owner: string, conflict?: string): string | undefined {
  const timer = (content: unknown) =>
    parse(entry, content)?.items.find(([key]) => key === 'timer')?.[1];
  const retained = timer(kv.get(storeKey(entry, owner)));
  if (!conflict) return retained;
  try {
    return mergeTimer(retained, timer(JSON.parse(conflict)));
  } catch {
    return retained;
  }
}

// Owner, Post 235542: timers and alarms saved only on this device (Timer never opened here after shared storage
// began syncing) carry over too. They are read once per device, like the pre-sync import above, into the first
// opening account, merged with the synced Timer value and left in place in the old namespace.

let localUnreadable = false; // this page load could not read it; the next launch tries again
// Wait at most once per session. A failed or slow launch releases Clock without retiring
// a source it has not seen. Subsequent reads can still pick up a successful retry.
async function adopt(
  entry: Builtin,
  owner: string,
  signal: AbortSignal,
  session: number | undefined,
  closed: () => boolean,
): Promise<'closed' | 'quota' | undefined> {
  const job = adoptions.find(({ into }) => into === entry);
  if (!job) return;
  if (sync && session !== waited) {
    const ready = sync.afterRead();
    await new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', finish);
        resolve();
      };
      const timer = setTimeout(finish, 8_000);
      signal.addEventListener('abort', finish, { once: true });
      void ready.then(finish);
    });
    if (closed()) return 'closed';
    waited = session;
  }
  let local: string | undefined;
  let localRead = false;
  if (!localUnreadable && !kv.get(migratedKey(job.from))) {
    const items = await builtinLocalShared(job.from.key, signal);
    if (closed()) return 'closed';
    // Unreadable now (blocked or moved storage): try again on a later launch rather than lose it.
    if (items === 'unavailable') localUnreadable = true;
    else if (!kv.get(migratedKey(job.from))) {
      localRead = true;
      local = items.find(([k]) => k === 'timer')?.[1];
    }
  }
  // Sample the retained source only after the last await. A retry can replace it while
  // IndexedDB is opening. An unsigned, pre-sync save precedes every signed revision.
  const marker = adoptedKey(entry, owner);
  const seen = kv.get(marker) as { at: number; id: string } | undefined;
  const { at, id, pending, base } = load(owner, job.from.tag);
  const revision = { at, id };
  const synced =
    typeof seen?.at === 'number' && !newer(revision, seen)
      ? undefined
      : retainedTimer(job.from, owner, pending ? base : undefined);
  const value = mergeTimer(synced, local);
  if (value) {
    const key = storeKey(entry, owner);
    const items = parse(entry, kv.get(key))?.items ?? [];
    const waiting = items.find(([k]) => k === ADOPTED)?.[1];
    const next = [...items.filter(([k]) => k !== ADOPTED), [ADOPTED, mergeTimer(waiting, value)]];
    if (!validItems(next) || !kv.durably(key, normalized(entry, next))) return 'quota';
    // Visitors have no account journal. A registered account must checkpoint even
    // an identical retry before either source can be marked complete.
    if (owner && sync && !notify.get(entry.tag)?.('checkpoint')) return 'quota';
  }
  if (localRead && !kv.durably(migratedKey(job.from), true)) return 'quota';
  if (synced && !kv.durably(marker, revision)) return 'quota';
}

// The napplet view restarts these sessions when the account changes.
export const accountScopedStorage = (manifest: NappletManifest): boolean => !!builtin(manifest);

export function builtinSharedStorage(
  manifest: NappletManifest,
  account: () => string,
  previous: ReturnType<typeof NappletStorage>,
) {
  const entry = builtin(manifest);
  if (!entry) return;
  // A running napplet keeps what it read in memory. Bind each session to the account it
  // opened under so that state cannot be written into another account's record.
  const bound = account();
  return async (command: StorageCommand, signal: AbortSignal): Promise<StorageResult> => {
    const owner = account();
    if (owner !== bound) return { error: 'closed' };
    const key = storeKey(entry, owner);
    const read = () => parse(entry, kv.get(key));
    const coordinator = sync;
    const session = coordinator?.sessionId(owner);
    const closed = () =>
      signal.aborted ||
      account() !== owner ||
      coordinator !== sync ||
      (!!coordinator && (session === undefined || coordinator.sessionId(owner) !== session));
    if (closed()) return { error: 'closed' };
    let current = read();
    // Import the pre-sync, device-local namespace only once, into the first
    // opening account (or visitor). A relay record received first takes precedence.
    if (!kv.get(migratedKey(entry))) {
      if (!current) {
        const result = await previous({ operation: 'snapshot', scope: 'shared' }, signal);
        if (result.error) return result;
        if (closed()) return { error: 'closed' };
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
    // A save followed by removal acknowledges only what Clock has read. Do not stage
    // another revision inside those writes: the removal would discard it unread.
    if (command.operation !== 'set' && command.operation !== 'remove') {
      const adopted = await adopt(entry, owner, signal, session, closed);
      if (adopted === 'quota') return { error: 'storage-quota' };
      if (adopted === 'closed' || closed()) return { error: 'closed' };
    }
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
