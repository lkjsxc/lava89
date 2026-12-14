import { createSignal } from '../shared/signal.ts';
import { kv } from '../shared/storage.ts';
import type { SyncClient, SyncMode } from './client-sync.ts';
// General record coordinator. The Worker verifies, hashes, encrypts, signs and owns relay traffic.
import { adopt, apply, type Binding, type Entry, reconcile } from './record-sync-entry.ts';
import {
  canonical,
  eligible,
  initial,
  intentKey,
  key,
  load,
  persist,
  QUIET_MS,
  refresh,
  saveEdit,
  seed,
} from './record-sync-meta.ts';
import { sendEdit } from './record-sync-write.ts';

export { canonical, QUIET_MS } from './record-sync-meta.ts';
export const HIDDEN_MS = 10 * 60_000;
export function createRecordSync(client: SyncClient) {
  const entries = new Map<string, Entry>(); // at most 16 registered feature/scope records
  let account = '';
  let enabled = false;
  let generation = 0;
  let reading = false;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  let suspended = false;
  let changingOwner = false;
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
      (entry.orderByEdit && !eligible(entry.meta.pending)) ||
      entry.refused === entry.meta.pending
    )
      return;
    const now = Date.now();
    entry.changed = Math.min(entry.changed, now);
    entry.meta.attempt = Math.min(entry.meta.attempt, now);
    const delay = Math.max(
      0,
      entry.changed + QUIET_MS - Date.now(),
      entry.meta.attempt + QUIET_MS - Date.now(),
    );
    entry.timer = setTimeout(() => void write(tag, entry), delay);
  };
  const write = async (tag: string, entry: Entry): Promise<void> => {
    clearTimeout(entry.timer);
    entry.timer = undefined;
    if (!enabled || !readSettled || entry.writing) return;
    const epoch = generation;
    await sendEdit(
      client,
      account,
      tag,
      entry,
      () => generation === epoch && readSettled,
      () => generation === epoch,
      () => schedule(tag, entry),
    );
  };
  const read = async (): Promise<void> => {
    if (!enabled || reading || !entries.size) return;
    clearTimeout(retryTimer);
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
    if (result.status === 'ok')
      await Promise.all(
        [...entries].map(([tag, entry]) =>
          reconcile(account, tag, entry, result, () => epoch === generation),
        ),
      );
    if (epoch !== generation) return;
    reading = false;
    readSettled = result.status === 'ok';
    if (readSettled) failures = 0;
    else if (
      ['offline', 'busy', 'no-write-relay'].includes(result.status) &&
      failures < 3 &&
      [...entries.values()].some((e) => e.orderByEdit)
    )
      retryTimer = setTimeout(() => void read(), [5000, 15000, 60000][failures++]);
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
  const unwatch = kv.onChanged((name) => {
    if (!account || suspended) return;
    for (const [tag, entry] of entries) {
      if (!entry.orderByEdit || (name !== intentKey(account, tag) && name !== key(account, tag)))
        continue;
      const epoch = generation;
      const update = () => {
        if (epoch !== generation || entry.unsaved) return;
        const previous = entry.meta.edit;
        adopt(account, tag, entry);
        if (previous !== entry.meta.edit) entry.changed = Date.now();
        schedule(tag, entry);
      };
      const idle = entry.gesture?.beforeApply();
      if (idle) void idle.then(update);
      else update();
    }
  });
  const suspend = (next = account): void => {
    changingOwner = next !== account;
    if (changingOwner) for (const entry of entries.values()) entry.gesture?.cancel();
    clearTimeout(retryTimer);
    failures = 0;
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
        if (changingOwner) return false;
        const current = canonical(entry.snapshot());
        const checkpoint = change === 'checkpoint';
        if (!checkpoint && current === entry.seen && !entry.unsaved && change !== 'storage') return;
        if (!checkpoint) entry.seen = current;
        if (!account || (suspended && !entry.orderByEdit)) return;
        refresh(account, tag, entry);
        if (change === 'storage') {
          if (entry.orderByEdit) {
            entry.changed = Date.now();
            schedule(tag, entry);
          }
          return;
        }
        if (change === true) {
          if (!entry.orderByEdit) persist(account, tag, entry);
          else if (!entry.meta.pending && !entry.meta.base) seed(account, tag, current);
          return;
        }
        if (!saveEdit(account, tag, entry, current, checkpoint)) {
          entry.unsaved = entry.orderByEdit;
          return false;
        }
        entry.unsaved = false;
        entry.changed = Date.now();
        schedule(tag, entry);
        return true;
      };
    },
    session(next: string, on: boolean, mode: SyncMode = on ? 'local' : 'opt-out'): void {
      on = Boolean(next && on);
      if (!suspended && account === next && enabled === on) return;
      suspend(next);
      if (account !== next) {
        account = next;
        for (const [tag, entry] of entries) {
          entry.bindOwner?.(next);
          entry.unsaved = false;
          entry.meta = next ? load(next, tag, entry.project) : initial();
          entry.refused = undefined;
          entry.changed = Date.now();
          const saved = entry.meta.pending ?? entry.meta.base ?? entry.meta.local;
          if (next) {
            if (saved && !apply(entry, saved, Boolean(entry.meta.pending))) entry.meta = initial();
          }
          entry.seen = canonical(entry.snapshot());
          if (next && !entry.orderByEdit) persist(account, tag, entry);
          else if (next && !saved) seed(account, tag, entry.seen);
        }
      } else {
        for (const entry of entries.values()) entry.seen = canonical(entry.snapshot());
      }
      changingOwner = false;
      suspended = false;
      enabled = on;
      client.session(next, mode);
      if (enabled) void read();
      else launchReady.set(true);
    },
    dispose(): void {
      suspend();
      unwatch();
      for (const entry of entries.values()) entry.dispose?.();
      launchReady.set(true);
      retry();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', show);
    },
  };
}
