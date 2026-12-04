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
  intentAt?: number; // seconds of the last actual edit, not the publication attempt
};
export const initial = (): Meta => ({ at: -1, id: '', attempt: -QUIET_MS });
type Revision = Pick<SyncRecord, 'at' | 'id'>;
export const sameRevision = (a: Revision, b: Revision): boolean => a.at === b.at && a.id === b.id;
export const newer = (record: Revision, meta: Revision): boolean =>
  record.at > meta.at || (record.at === meta.at && record.id < meta.id);
export const key = (account: string, tag: string): string => `sync:${account}:${tag}`;

export type Projection = (content: unknown) => unknown;

export function load(account: string, tag: string, project?: Projection): Meta {
  const value = kv.get(key(account, tag)) as Partial<Meta> | undefined;
  const text = (s: unknown): string | undefined => {
    if (typeof s !== 'string' || s.length > 32768) return;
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
    project && projectedPending === base && value?.pending !== value?.base
      ? undefined
      : projectedPending;
  return {
    base,
    local: text(value?.local),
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

export const canonical = (value: unknown): string =>
  JSON.stringify(value, (_, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item,
  );

export function persist(account: string, tag: string, entry: { meta: Meta; seen: string }): void {
  if (account)
    kv.set(key(account, tag), {
      ...entry.meta,
      local:
        !entry.meta.base && !entry.meta.pending && entry.seen.length <= 32768
          ? entry.seen
          : undefined,
      intentAt: entry.meta.pending ? entry.meta.intentAt : undefined,
      pending:
        entry.meta.pending && entry.meta.pending.length <= 32768 ? entry.meta.pending : undefined,
    });
}

// A WM record replaces the entire tree. The last actual edit must win even when an
// idle page's debounce/hidden flush or restored pending write runs much later.
export function stage(
  entry: { meta: Meta; orderByEdit?: boolean },
  pending: string | undefined,
): void {
  const { meta, orderByEdit } = entry;
  meta.pending = pending;
  meta.intentAt =
    pending && orderByEdit ? Math.max(Math.floor(Date.now() / 1000), meta.at + 1) : undefined;
}
export const staleIntent = (meta: Meta, record: Revision): boolean =>
  meta.intentAt !== undefined && record.at > meta.intentAt;
