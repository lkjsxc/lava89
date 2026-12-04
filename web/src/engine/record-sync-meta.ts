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
};
export const initial = (): Meta => ({ at: -1, id: '', attempt: -QUIET_MS });
type Revision = Pick<SyncRecord, 'at' | 'id'>;
export const sameRevision = (a: Revision, b: Revision): boolean => a.at === b.at && a.id === b.id;
export const newer = (record: Revision, meta: Revision): boolean =>
  record.at > meta.at || (record.at === meta.at && record.id < meta.id);
export const key = (account: string, tag: string): string => `sync:${account}:${tag}`;

export function load(account: string, tag: string): Meta {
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
      pending:
        entry.meta.pending && entry.meta.pending.length <= 32768 ? entry.meta.pending : undefined,
    });
}
