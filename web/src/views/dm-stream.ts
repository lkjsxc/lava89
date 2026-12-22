// At most a head and an older-page subscription, with the Worker's private byte budget.
import type { DmMessage, DmSnapshot } from '../engine/protocol.ts';
import { dmSubscription } from './dm-subscription.ts';
import { dmVisible } from './dm-surface.ts';
import type { ViewEnv } from './registry.ts';

// The mock and older snapshots lack charges. Cache a UTF-16 estimate across Seen changes.
type CachedMessage = DmMessage & { readonly retainedBytes: number };
function charged(row: DmMessage): CachedMessage {
  return row.retainedBytes === undefined
    ? { ...row, retainedBytes: 768 + 2 * JSON.stringify(row).length }
    : (row as CachedMessage);
}
const pageSize = 100;

export function createDmStream(o: {
  env: ViewEnv;
  account: string;
  peers: readonly string[];
  /** Read-only NIP-04 history (protocol 26): the chosen room is opened by key, never by its people. */
  archive?: { readonly conversation: string };
  anchor?(): string | undefined;
  changed(): void;
}) {
  let snapshot: DmSnapshot | undefined,
    room: string | undefined,
    stopped = false,
    loading = false;
  let head: ReturnType<typeof dmSubscription> | undefined,
    page: ReturnType<typeof dmSubscription> | undefined;
  let pageBefore = '',
    pageLast = '',
    waiting = false;
  const records = new Map<string, CachedMessage>(); // charged until eviction or disposal
  let bytes = 0;
  let rows: readonly DmMessage[] = [];
  const authors = new Map<string, NonNullable<DmSnapshot['people']>[number]>(); // <=2048 public models
  const same = (keys: readonly string[]): boolean => {
    const a = [...new Set([o.account, ...o.peers])].sort(),
      b = [...new Set(keys)].sort();
    return a.length === b.length && a.every((key, i) => key === b[i]);
  };
  const accept = (value: DmSnapshot, old: boolean): void => {
    if (stopped) return;
    for (const author of value.people ?? []) {
      if (authors.size < 2048 || authors.has(author.pubkey)) authors.set(author.pubkey, author);
    }
    room ??= value.conversation;
    for (const message of value.messages) {
      const next = charged(message);
      bytes += next.retainedBytes - (records.get(message.id)?.retainedBytes ?? 0);
      records.set(message.id, next);
    }
    const merged = [...records.values()].sort((a, b) => b.at - a.at || b.id.localeCompare(a.id));
    const budget = value.retentionBytes ?? 8 * 1024 * 1024;
    let trimmedTail = false;
    if (bytes > budget) {
      // Keep the live head for Seen and the mounted window. Remove distant rows
      // in one pass, even when one incoming message displaces many small ones.
      const anchor = o.anchor?.() ?? (pageBefore || rows[0]?.id);
      const at = merged.findIndex((m) => m.id === anchor);
      const start = at < 0 ? (old ? merged.length - pageSize : 0) : at;
      let left = pageSize,
        end = merged.length;
      while (bytes > budget && (left < start || end > start + pageSize)) {
        const fromHead = start - left > end - start - pageSize;
        const row = merged[fromHead ? left++ : --end];
        if (!row) break;
        records.delete(row.id);
        bytes -= row.retainedBytes;
      }
      trimmedTail = end < merged.length;
      merged.length = end;
      merged.splice(pageSize, left - pageSize);
    }
    rows = merged;
    if (!snapshot || old || !page) snapshot = value;
    else
      snapshot = {
        ...snapshot,
        people: value.people,
        blocked: value.blocked,
        undecryptable: value.undecryptable,
        ...(value.phase === 'failed' ? { phase: value.phase, error: value.error } : {}),
      };
    if (trimmedTail) snapshot = { ...snapshot, more: true };
    if (old || !page) {
      const tail = value.messages.at(-1)?.id ?? '';
      if (
        tail !== pageLast ||
        value.phase === 'live' ||
        value.phase === 'failed' ||
        value.phase === 'unsupported'
      )
        waiting = false;
      pageLast = tail;
    }
    loading = !!waiting;
    o.changed();
  };
  const openHead = (): void => {
    head?.close();
    head = dmSubscription(
      o.env,
      {
        account: o.account,
        ...(o.archive ? { archive: true } : {}),
        ...(room ? { conversation: room } : { participants: o.peers }),
        limit: pageSize,
      },
      (value) => accept(value, false),
    );
  };
  const open = (): void => {
    head?.close();
    page?.close();
    page = undefined;
    room = o.archive?.conversation;
    snapshot = undefined;
    records.clear();
    bytes = 0;
    rows = [];
    authors.clear();
    loading = waiting = false;
    pageBefore = pageLast = '';
    if (o.archive || (o.env.engine.info.get()?.version ?? 0) >= 8) openHead();
    else
      head = dmSubscription(o.env, { account: o.account, limit: pageSize }, (value) => {
        if (stopped) return;
        const found = value.conversations.find((c) => same(c.participants));
        if (found) {
          room = found.key;
          openHead();
        } else {
          snapshot = { ...value, conversations: [], messages: [], more: false };
          o.changed();
        }
      });
    o.changed();
  };
  const more = (): void => {
    if (stopped || !dmVisible(o.env) || waiting || !room || !snapshot?.more) return;
    const oldest = rows.at(-1)?.id;
    if (!oldest) {
      waiting = loading = true;
      head?.more();
      o.changed();
      return;
    }
    waiting = loading = true;
    if (oldest !== pageBefore) {
      page?.close();
      pageBefore = oldest;
      pageLast = '';
      page = dmSubscription(
        o.env,
        {
          account: o.account,
          ...(o.archive ? { archive: true } : {}),
          conversation: room,
          before: oldest,
          beforeAt: rows.at(-1)?.at,
          limit: pageSize,
        },
        (value) => accept(value, true),
      );
    } else page?.more();
    o.changed();
  };
  queueMicrotask(() => {
    if (!stopped) open();
  });
  return {
    open,
    more,
    rows: () => rows,
    snapshot: () => (snapshot ? { ...snapshot, people: [...authors.values()] } : undefined),
    loading: () => loading,
    room: () => room,
    known: (id: string) => records.get(id),
    ackSeen(ids: readonly string[]): void {
      for (const id of ids) {
        const row = records.get(id);
        if (row?.unread) records.set(id, { ...row, unread: false });
      }
      rows = rows.map((row) => records.get(row.id) ?? row);
    },
    dispose(): void {
      stopped = true;
      head?.close();
      page?.close();
      records.clear();
      bytes = 0;
      rows = [];
      authors.clear();
      snapshot = undefined;
    },
  };
}
