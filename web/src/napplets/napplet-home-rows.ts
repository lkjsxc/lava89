import type { NoteRow } from '../engine/protocol.ts';
import type { ViewEnv } from '../views/registry.ts';
import { nappletRead } from './napplet-reads.ts';

const BATCH = 64;

/** The view asks for ordinary laid-out notes by exact ID. Its ranked sections own their order. */
export function createNappletHomeRows(env: ViewEnv, el: HTMLElement, changed: () => void) {
  // Only IDs in the visible section previews (or the one expanded section) own reads.
  const reads = new Map<string, { close(): void; rows: readonly NoteRow[]; waiting: boolean }>();
  let account = '';
  const clear = (): void => {
    for (const read of reads.values()) read.close();
    reads.clear();
  };
  return {
    select(ids: readonly string[]): ReadonlyMap<string, NoteRow> {
      const next = env.engine.me();
      if (account !== next) {
        clear();
        account = next;
      }
      const sorted = [...new Set(ids)].sort();
      const required = new Map<string, string[]>();
      for (let i = 0; i < sorted.length; i += BATCH) {
        const batch = sorted.slice(i, i + BATCH);
        required.set(batch.join(','), batch);
      }
      for (const [key, read] of reads) {
        if (required.has(key)) continue;
        read.close();
        reads.delete(key);
      }
      for (const [key, batch] of required) {
        if (reads.has(key)) continue;
        const read = { close: () => {}, rows: [] as readonly NoteRow[], waiting: true };
        reads.set(key, read);
        read.close = nappletRead(
          env.engine,
          {
            source: 'custom',
            account: account || undefined,
            applet: { filter: { ids: batch, kinds: [5129, 15129, 35129], limit: batch.length } },
          },
          batch.length,
          (rows, state) => {
            read.rows = rows.filter((row): row is NoteRow => row.kind === 'note');
            read.waiting = !state || state.phase === 'cache';
            changed();
          },
          el,
        );
      }
      return new Map([...reads.values()].flatMap(({ rows }) => rows.map((row) => [row.id, row])));
    },
    loading: (): boolean => [...reads.values()].some((read) => read.waiting),
    dispose: clear,
  };
}
