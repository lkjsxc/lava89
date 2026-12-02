// General record coordinator. The Worker verifies, hashes, encrypts, signs and owns relay traffic.
import { createSignal } from '../shared/signal.ts';
import { kv } from '../shared/storage.ts';
import type { SyncClient, SyncMode, SyncReply } from './client-sync.ts';
import type { SyncRecord } from './protocol.ts';

export const QUIET_MS = 60_000;
export const HIDDEN_MS = 10 * 60_000;
export const canonical = (value: unknown): string =>
  JSON.stringify(value, (_, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item,
  );

type Binding = {
  snapshot(): unknown;
  /** Validate and apply without emitting a local mutation; false on invalid data. */
  apply(content: unknown): boolean;
};
type Meta = {
  base?: string;
  local?: string;
  pending?: string;
  at: number;
  id: string;
  attempt: number;
};
type Entry = Binding & {
  meta: Meta;
  seen: string;
  changed: number;
  timer?: ReturnType<typeof setTimeout>;
  writing: boolean;
  refused?: string;
};
const initial = (): Meta => ({ at: -1, id: '', attempt: -QUIET_MS });
const newer = (record: SyncRecord, meta: Meta): boolean =>
  record.at > meta.at || (record.at === meta.at && record.id < meta.id);
const key = (account: string, tag: string): string => `sync:${account}:${tag}`;

function load(account: string, tag: string): Meta {
  const value = kv.get(key(account, tag)) as Partial<Meta> | undefined;
  const text = (s: unknown): string | undefined =>
    typeof s === 'string' && s.length <= 32768 ? s : undefined;
  return {
    base: text(value?.base),
    local: text(value?.local),
    pending: text(value?.pending),
    at: typeof value?.at === 'number' ? value.at : -1,
    id: typeof value?.id === 'string' ? value.id : '',
    attempt: typeof value?.attempt === 'number' ? value.attempt : -QUIET_MS,
  };
}
export function createRecordSync(client: SyncClient) {
  const entries = new Map<string, Entry>(); // at most 16 registered feature/scope records
  let account = '';
  let enabled = false;
  let generation = 0;
  let reading = false;
  let suspended = false;
  let readSettled = false;
  const launchReady = createSignal(false);
  let hiddenAt: number | undefined;
  const persist = (tag: string, entry: Entry): void => {
    if (account)
      kv.set(key(account, tag), {
        ...entry.meta,
        local:
          !entry.meta.base && !entry.meta.pending && entry.seen.length <= 32768
            ? entry.seen
            : undefined,
        pending:
          entry.meta.pending && entry.meta.pending.length <= 32768 ? entry.meta.pending : undefined,
      });
  };
  const stopTimers = (): void => {
    for (const entry of entries.values()) {
      clearTimeout(entry.timer);
      entry.timer = undefined;
      entry.writing = false;
    }
  };
  const schedule = (tag: string, entry: Entry): void => {
    clearTimeout(entry.timer);
    entry.timer = undefined;
    if (
      !enabled ||
      !readSettled ||
      entry.writing ||
      !entry.meta.pending ||
      entry.refused === entry.meta.pending
    )
      return;
    const delay = Math.max(
      0,
      entry.changed + QUIET_MS - Date.now(),
      entry.meta.attempt + QUIET_MS - Date.now(),
    );
    entry.timer = setTimeout(() => void write(tag, entry), delay);
  };
  const apply = (entry: Entry, text: string): boolean => {
    try {
      if (!entry.apply(JSON.parse(text))) return false;
      entry.seen = canonical(entry.snapshot());
      return true;
    } catch {
      return false;
    }
  };
  const write = async (tag: string, entry: Entry): Promise<void> => {
    clearTimeout(entry.timer);
    entry.timer = undefined;
    const sent = entry.meta.pending;
    if (!enabled || !readSettled || entry.writing || !sent || entry.refused === sent) return;
    const shared = load(account, tag);
    if (sent.length <= 32768 && shared.pending !== sent) return;
    entry.meta.attempt = Math.max(entry.meta.attempt, shared.attempt);
    if (Date.now() - entry.meta.attempt < QUIET_MS) {
      schedule(tag, entry);
      return;
    }
    entry.writing = true;
    entry.meta.attempt = Date.now();
    persist(tag, entry);
    const epoch = generation;
    const result = await client.request(account, { op: 'write', tag, content: JSON.parse(sent) });
    if (epoch !== generation) return;
    entry.writing = false;
    // Rate limiting uses completion as the conservative floor; a hidden flush never bypasses it.
    const latest = load(account, tag);
    entry.meta.attempt = Date.now();
    if (latest.pending && latest.pending !== sent && latest.pending !== entry.meta.pending)
      entry.meta.pending = latest.pending;
    if (result.status === 'ok' || result.status === 'unchanged') {
      entry.meta.base = sent;
      if (entry.meta.pending === sent)
        entry.meta.pending = entry.seen === sent ? undefined : entry.seen;
      const record = result.records.find((r) => r.tag === tag);
      if (record) {
        entry.meta.at = record.at;
        entry.meta.id = record.id;
      } else {
        entry.meta.at = -1;
        entry.meta.id = '';
      }
    } else if (result.status === 'too-large') entry.refused = sent;
    persist(tag, entry);
    // Retry a shared-worker rate conflict once the interval expires; offline/refusal waits for a new edit or wake.
    if (
      result.status === 'ok' ||
      result.status === 'unchanged' ||
      result.status === 'rate-limited' ||
      result.status === 'busy' ||
      entry.meta.pending !== sent
    )
      schedule(tag, entry);
  };
  const receive = (result: SyncReply): void => {
    if (result.status !== 'ok') return;
    for (const record of result.records) {
      const entry = entries.get(record.tag);
      if (
        !entry ||
        entry.meta.pending ||
        entry.writing ||
        load(account, record.tag).pending ||
        !newer(record, entry.meta)
      )
        continue;
      const text = canonical(record.content);
      if (!apply(entry, text)) continue;
      entry.meta.base = text;
      entry.meta.at = record.at;
      entry.meta.id = record.id;
      persist(record.tag, entry);
    }
  };
  const read = async (): Promise<void> => {
    if (!enabled || reading || !entries.size) return;
    readSettled = false;
    launchReady.set(false);
    reading = true;
    const epoch = generation;
    const known = Object.fromEntries(
      [...entries].flatMap(([tag, entry]) =>
        entry.meta.base && entry.meta.id && !entry.meta.pending ? [[tag, entry.meta.id]] : [],
      ),
    );
    const result = await client.request(account, { op: 'read', tags: [...entries.keys()], known });
    if (epoch !== generation) return;
    reading = false;
    readSettled = result.status === 'ok';
    receive(result);
    for (const [tag, entry] of entries) schedule(tag, entry);
    launchReady.set(true); // adoption is complete, even if the finite read failed
  };
  const flush = (): void => {
    for (const [tag, entry] of entries) void write(tag, entry);
  };
  const hide = (): void => {
    hiddenAt ??= Date.now();
    flush();
  };
  const show = (): void => {
    const since = hiddenAt;
    hiddenAt = undefined;
    if (since !== undefined && Date.now() - since > HIDDEN_MS) void read();
  };
  const visibility = (): void => (document.visibilityState === 'hidden' ? hide() : show());
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('pagehide', hide);
  window.addEventListener('pageshow', show);
  const retry = client.onRetry(() => void read());
  const suspend = (): void => {
    suspended = true;
    generation++;
    enabled = false;
    stopTimers();
    client.cancel();
    reading = false;
    readSettled = false;
    launchReady.set(false);
  };
  return {
    suspend,
    afterRead: (): Promise<void> =>
      launchReady.get()
        ? Promise.resolve()
        : new Promise((resolve) => {
            const off = launchReady.subscribe((ready) => {
              if (ready) {
                off();
                resolve();
              }
            });
          }),
    register(tag: string, binding: Binding): (initial?: boolean) => void {
      if (entries.size >= 16 || entries.has(tag) || enabled)
        throw new Error('sync registration must precede start');
      const entry: Entry = {
        ...binding,
        meta: initial(),
        seen: canonical(binding.snapshot()),
        changed: Date.now(),
        writing: false,
      };
      entries.set(tag, entry);
      return (initial = false) => {
        const current = canonical(entry.snapshot());
        if (current === entry.seen) return;
        entry.seen = current;
        if (!account || suspended) return;
        if (initial) {
          persist(tag, entry);
          return;
        }
        entry.meta.pending = current === entry.meta.base && !entry.writing ? undefined : current;
        entry.changed = Date.now();
        persist(tag, entry);
        schedule(tag, entry);
      };
    },
    session(next: string, on: boolean, mode: SyncMode = on ? 'local' : 'opt-out'): void {
      on = Boolean(next && on);
      if (!suspended && account === next && enabled === on) return;
      suspend();
      if (account !== next) {
        account = next;
        for (const [tag, entry] of entries) {
          entry.meta = next ? load(next, tag) : initial();
          entry.refused = undefined;
          entry.changed = Date.now();
          const saved = entry.meta.pending ?? entry.meta.base ?? entry.meta.local;
          if (next) {
            if (saved && !apply(entry, saved)) entry.meta = initial();
          }
          entry.seen = canonical(entry.snapshot());
          if (next) persist(tag, entry);
        }
      } else {
        for (const entry of entries.values()) entry.seen = canonical(entry.snapshot());
      }
      suspended = false;
      enabled = on;
      client.session(next, mode);
      if (enabled) void read();
      else launchReady.set(true);
    },
    dispose(): void {
      suspend();
      launchReady.set(true);
      retry();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', show);
    },
  };
}
