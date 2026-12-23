// Persisted per-account record metadata and its bounded storage representation.
import { kv } from '../shared/storage.ts';
import type { SyncRecord } from './protocol.ts';

export const QUIET_MS = 60_000;
export type Meta = {
  base?: string;
  local?: string;
  pending?: string;
  at: number;
  id: string;
  attempt: number;
  edit?: string; // Unique token of the last committed full-family edit.
  proposal?: Revision;
  sent?: string[]; // At most 8 IDs this device signed since base; a relay may hold one without an OK.
  origin?: Revision; // Verified revision observed when this edit was made.
  intentAt?: number; // seconds of the last actual edit, not the publication attempt
};
export const initial = (): Meta => ({ at: -1, id: '', attempt: -QUIET_MS });
type Revision = Pick<SyncRecord, 'at' | 'id'>;
export const sameRevision = (a: Revision, b: Revision): boolean => a.at === b.at && a.id === b.id;
export const newer = (record: Revision, meta: Revision): boolean =>
  record.at > meta.at || (record.at === meta.at && record.id < meta.id);
export const key = (account: string, tag: string): string => `sync:${account}:${tag}`;

// Only a local edit writes this register. A relay result can acknowledge a token
// in the metadata, but can never replace the register, even between two tasks.
export const intentKey = (account: string, tag: string) => `wm:commit:${account}:${tag}:tree`;
// ACK removes pending from metadata, but the register still records the
// last locally chosen weights. A workspace cache write can fail independently.
export function committedEdit(account: string, tag: string): unknown {
  const saved = kv.get(intentKey(account, tag)) as Partial<Meta> | undefined;
  if (!saved?.edit || typeof saved.pending !== 'string') return;
  try {
    return JSON.parse(saved.pending);
  } catch {
    return;
  }
}
export const seeded = (account: string, tag: string): string | undefined => {
  const text = kv.get(seedKey(account, tag));
  return typeof text === 'string' ? text : undefined;
};
const seedKey = (account: string, tag: string) => `wm:seed:${account}:${tag}:tree`;
export const seed = (account: string, tag: string, seen: string) =>
  kv.persist(seedKey(account, tag), seen);

// The page storage lease requires Web Locks. Never hold one while awaiting
// gestures, signing or network I/O. An edit itself is a single synchronous put.
export function serialize<T>(
  account: string,
  tag: string,
  ordered: boolean | undefined,
  run: () => T,
): Promise<T> | T {
  if (!ordered || !navigator.locks) return run();
  return navigator.locks.request(`lava89:${key(account, tag)}`, run);
}
export const eligible = (text: string): boolean =>
  text.length <= 32768 && new TextEncoder().encode(text).length <= 32768;

export type Projection = (content: unknown) => unknown;

export function load(account: string, tag: string, project?: Projection): Meta {
  const metadata = kv.get(key(account, tag)) as Partial<Meta> | undefined;
  const intent = kv.get(intentKey(account, tag)) as Partial<Meta> | undefined;
  const value =
    intent?.edit && intent.edit !== metadata?.edit ? { ...metadata, ...intent } : metadata;
  const text = (s: unknown): string | undefined => {
    if (typeof s !== 'string') return;
    if (!project) return s;
    try {
      return canonical(project(JSON.parse(s)));
    } catch {
      return;
    }
  };
  const base = text(value?.base);
  const projectedPending = text(value?.pending);
  const pending =
    !value?.edit && project && projectedPending === base && value?.pending !== value?.base
      ? undefined
      : projectedPending;
  return {
    edit: typeof value?.edit === 'string' ? value?.edit : undefined,
    proposal: pending ? value?.proposal : undefined,
    sent: pending && Array.isArray(value?.sent) ? value.sent : undefined,
    origin: pending ? value?.origin : undefined,
    base,
    local: text(value?.local ?? (!base && !pending ? kv.get(seedKey(account, tag)) : undefined)),
    pending,
    at: typeof value?.at === 'number' ? value.at : -1,
    id: typeof value?.id === 'string' ? value.id : '',
    attempt: typeof value?.attempt === 'number' ? value.attempt : -QUIET_MS,
    intentAt:
      pending &&
      typeof value?.intentAt === 'number' &&
      Number.isSafeInteger(value.intentAt) &&
      value.intentAt >= 0
        ? value.intentAt
        : undefined,
  };
}

// The journal is shared by every page for the same account and family.
export function refresh(
  account: string,
  tag: string,
  entry: { meta: Meta; project?: Projection; orderByEdit?: boolean },
): Meta {
  const shared = load(account, tag, entry.project);
  if (entry.orderByEdit) entry.meta = shared;
  return shared;
}

export const canonical = (value: unknown): string =>
  JSON.stringify(value, (_, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item,
  );

type Snapshot = { meta: Meta; seen: string; orderByEdit?: boolean };

function journal(entry: Snapshot): Meta {
  return {
    ...entry.meta,
    local:
      !entry.meta.base && !entry.meta.pending && (entry.orderByEdit || entry.seen.length <= 32768)
        ? entry.seen
        : undefined,
    intentAt: entry.meta.pending ? entry.meta.intentAt : undefined,
    pending:
      entry.orderByEdit || (entry.meta.pending && entry.meta.pending.length <= 32768)
        ? entry.meta.pending
        : undefined,
  };
}

export function persist(account: string, tag: string, entry: Snapshot): boolean {
  if (!account) return false;
  const saved = journal(entry);
  const name = key(account, tag);
  if (entry.orderByEdit) {
    // The edit register remains authoritative across quota errors. A metadata
    // failure cannot authorize a proposal or mark an edit clean.
    return (
      kv.persist(name, saved) ||
      Boolean(saved.pending && saved.base && kv.persist(name, { ...saved, base: undefined }))
    );
  }
  kv.set(name, saved);
  return true;
}

// A migration may advance its marker only if session() can restore the exact snapshot.
// Keep an uncommitted edit out of the publication queue, including on page hide.
export function saveEdit(
  account: string,
  tag: string,
  entry: Snapshot & { orderByEdit?: boolean; writing: boolean },
  seen: string,
  checkpoint: boolean,
): boolean {
  if (entry.orderByEdit) {
    const next = { ...entry, meta: { ...entry.meta, edit: crypto.randomUUID() } };
    stage(next, seen);
    const { edit, pending, origin, intentAt } = next.meta;
    if (!kv.persist(intentKey(account, tag), { edit, pending, origin, intentAt })) return false;
    entry.meta = next.meta;
    entry.seen = seen;
    return true;
  }
  const predecessor = entry.writing;
  const pending = seen === entry.meta.base && !predecessor ? undefined : seen;
  if (!checkpoint) {
    stage(entry, pending);
    return persist(account, tag, entry);
  }
  const next = { meta: { ...entry.meta }, seen, orderByEdit: entry.orderByEdit };
  stage(next, pending);
  const saved = journal(next);
  if (seen.length > 32768 || (saved.pending ?? saved.base ?? saved.local) !== seen) return false;
  if (!kv.durably(key(account, tag), saved)) return false;
  entry.meta = next.meta;
  entry.seen = seen;
  return true;
}

export function acknowledge(
  entry: { meta: Meta; seen: string; orderByEdit?: boolean },
  record: SyncRecord,
  sent: string,
  generation?: string,
): void {
  const { meta } = entry;
  if (canonical(record.content) !== sent || (!sameRevision(record, meta) && !newer(record, meta)))
    return;
  // A sibling may have already acknowledged a newer edit. If the delayed
  // result supersedes that revision, reassert the latest local tree.
  const desired =
    entry.orderByEdit && generation !== meta.edit && !meta.pending ? meta.base : undefined;
  meta.base = sent;
  // The WM may have adopted a sibling's tree since this write started. Its
  // pending record already captures the latest edit independently of this page's view.
  if (meta.pending === sent && (!entry.orderByEdit || generation === meta.edit))
    meta.pending = entry.orderByEdit || entry.seen === sent ? undefined : entry.seen;
  if (!meta.pending) {
    meta.origin = undefined;
    meta.proposal = undefined;
    meta.sent = undefined;
  }
  meta.at = record.at;
  meta.id = record.id;
  if (desired && desired !== sent) stage(entry, desired);
}

// A WM record replaces the entire tree. The last actual edit must win even when an
// idle page's debounce/hidden flush or restored pending write runs much later.
export function stage(
  entry: { meta: Meta; orderByEdit?: boolean },
  pending: string | undefined,
): void {
  const { meta, orderByEdit } = entry;
  meta.pending = pending;
  if (orderByEdit) {
    if (!pending) meta.proposal = undefined;

    meta.origin = pending && meta.id ? { at: meta.at, id: meta.id } : undefined;
  }
  meta.intentAt =
    pending && orderByEdit
      ? Math.max(Math.floor(Date.now() / 1000), meta.at + 1, meta.intentAt ?? 0)
      : undefined;
}
