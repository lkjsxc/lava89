// General record coordinator. The Worker verifies, hashes, encrypts, signs and owns relay traffic.
import { createSignal } from '../shared/signal.ts';
import type { SyncClient, SyncMode, SyncReply } from './client-sync.ts';
import {
  acknowledge,
  canonical,
  initial,
  load,
  type Meta,
  newer,
  type Projection,
  persist,
  QUIET_MS,
  refresh,
  sameRevision,
  saveEdit,
  stage,
  staleIntent,
} from './record-sync-meta.ts';

export { canonical, QUIET_MS } from './record-sync-meta.ts';
export const HIDDEN_MS = 10 * 60_000;
type Binding = {
  snapshot(): unknown;
  orderByEdit?: boolean;
  receiveOnly?(content: unknown): boolean;
  gesture?: { beforeApply(): Promise<void> | undefined; cancel(): void };
  /** Validate and apply without emitting a local mutation; false on invalid data. */
  apply(content: unknown): boolean;
  /** An explicit, safe repair of invalid record data; not ordinary normalization. */
  repair?(content: unknown): unknown | undefined;
  project?: Projection;
};
type Entry = Binding & {
  meta: Meta;
  seen: string;
  changed: number;
  timer?: ReturnType<typeof setTimeout>;
  writing: boolean;
  refused?: string;
};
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
      entry.receiveOnly ||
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
    const shared = refresh(account, tag, entry);
    if (sent.length <= 32768 && shared.pending !== sent) return;
    entry.meta.attempt = Math.max(entry.meta.attempt, shared.attempt);
    if (Date.now() - entry.meta.attempt < QUIET_MS) {
      schedule(tag, entry);
      return;
    }
    entry.writing = true;
    entry.meta.attempt = Date.now();
    persist(account, tag, entry);
    const epoch = generation;
    const { at, id } = entry.meta;
    const result = await client.request(account, {
      op: 'write',
      tag,
      content: JSON.parse(sent),
      ...(id ? { after: { at, id } } : {}),
      ...(entry.meta.intentAt !== undefined ? { intentAt: entry.meta.intentAt } : {}),
    });
    if (epoch !== generation) return;
    entry.writing = false;
    const latest = refresh(account, tag, entry);
    entry.meta.attempt = Date.now();
    if (
      !entry.orderByEdit &&
      latest.pending &&
      latest.pending !== sent &&
      latest.pending !== entry.meta.pending
    )
      Object.assign(entry.meta, { pending: latest.pending, intentAt: latest.intentAt });
    const record = result.records.find((r) => r.tag === tag);
    if ((result.status === 'ok' || result.status === 'unchanged') && record)
      acknowledge(entry, record, sent);
    else if (result.status === 'too-large') entry.refused = sent;
    if (!entry.meta.pending) entry.meta.intentAt = undefined;
    persist(account, tag, entry);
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
  const reconcile = async (tag: string, entry: Entry, result: SyncReply, epoch: number) => {
    const idle = entry.gesture?.beforeApply();
    if (idle) await idle;
    if (epoch !== generation) return;
    for (const record of result.records) {
      if (record.tag !== tag) continue;
      const text = canonical(entry.project ? entry.project(record.content) : record.content);
      const shared = refresh(account, tag, entry).pending;
      if (
        (shared && shared !== (entry.meta.pending ?? text)) ||
        (!newer(record, entry.meta) &&
          (entry.meta.base !== undefined || !sameRevision(record, entry.meta)))
      )
        continue;
      // A retired record cannot publish a conflict. Keep both inputs for its recipient.
      if (entry.meta.pending && entry.meta.pending !== text && !staleIntent(entry.meta, record)) {
        if (entry.receiveOnly && !entry.receiveOnly(record.content)) continue;
        entry.meta.base = entry.receiveOnly ? text : undefined;
      } else {
        if (!apply(entry, text)) continue;
        stage(entry, undefined);
        entry.meta.base = text;
      }
      entry.meta.at = record.at;
      entry.meta.id = record.id;
      persist(account, record.tag, entry);
    }
    if (result.status !== 'ok') return;
    if (entry.repair && load(account, tag, entry.project).pending === entry.meta.pending) {
      const source = entry.meta.pending ?? entry.meta.base ?? canonical(entry.snapshot());
      const repaired = entry.repair(JSON.parse(source));
      if (repaired !== undefined && apply(entry, canonical(repaired))) {
        stage(entry, entry.seen === entry.meta.base ? undefined : entry.seen);
        entry.changed = Date.now();
        persist(account, tag, entry);
      }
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
    if (result.status === 'ok' || result.records.length)
      await Promise.all([...entries].map(([tag, entry]) => reconcile(tag, entry, result, epoch)));
    if (epoch !== generation) return;
    reading = false;
    readSettled = result.status === 'ok';
    for (const [tag, entry] of entries) schedule(tag, entry);
    launchReady.set(true); // local launches may proceed even when no records arrived
  };
  const flush = (): void => {
    for (const [tag, entry] of entries) if (!entry.receiveOnly) void write(tag, entry);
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
    sessionId: (owner: string) => (!suspended && owner === account ? generation : undefined),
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
    register(tag: string, binding: Binding) {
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
      return (change: boolean | 'storage' | 'checkpoint' = false) => {
        const current = canonical(entry.snapshot());
        const checkpoint = change === 'checkpoint';
        if (!checkpoint && current === entry.seen) return;
        if (!checkpoint) entry.seen = current;
        if (!account || suspended || change === 'storage') return;
        refresh(account, tag, entry);
        if (change === true) return persist(account, tag, entry);
        if (!saveEdit(account, tag, entry, current, checkpoint)) return false;
        entry.changed = Date.now();
        schedule(tag, entry);
        return true;
      };
    },
    session(next: string, on: boolean, mode: SyncMode = on ? 'local' : 'opt-out'): void {
      on = Boolean(next && on);
      if (!suspended && account === next && enabled === on) return;
      suspend();
      if (account !== next) {
        account = next;
        for (const [tag, entry] of entries) {
          entry.gesture?.cancel();
          entry.meta = next ? load(next, tag, entry.project) : initial();
          entry.refused = undefined;
          entry.changed = Date.now();
          const saved = entry.meta.pending ?? entry.meta.base ?? entry.meta.local;
          if (next) {
            if (saved && !apply(entry, saved)) entry.meta = initial();
          }
          entry.seen = canonical(entry.snapshot());
          if (next) persist(account, tag, entry);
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
