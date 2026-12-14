import type { Delivery, NoteOutboxStatus } from '../protocol.ts';
import type { Core } from './engine.ts';

export function createMockNoteOutbox({ post, world, resync }: Core) {
  const entries = new Map<string, NoteOutboxStatus>(); // At most 64 fixture publications.
  return {
    set(note: NoteOutboxStatus): void {
      const token = `${note.account}:${note.key}`;
      if (entries.get(token)?.phase === 'discarded') return;
      if (entries.size >= 64 && !entries.has(token))
        entries.delete(entries.keys().next().value ?? '');
      entries.set(token, note);
    },
    /** The first attempt of a newly signed note. */
    sending(account: string, key: string, id: string): void {
      this.set({ key, account, id, phase: 'sending', attempts: 1, delivery: [] });
    },
    query(account: string, keys: readonly string[]): void {
      post({
        t: 'note.outbox',
        account,
        keys,
        statuses: [...entries.values()].filter(
          (note) => note.account === account && keys.includes(note.key),
        ),
      });
    },
    discard(account: string, id: string): void {
      const key = `${account}:${id}`;
      const note = entries.get(key);
      if (!note || (note.phase !== 'sending' && note.phase !== 'retrying')) return;
      entries.set(key, { ...note, phase: 'discarded', delivery: [] });
      world.remove(note.id);
      resync();
    },
    finish(
      account: string,
      draft: string | undefined,
      id: string,
      outcome: 'unanswered' | 'refused' | 'normal',
      delivery: readonly Delivery[],
    ): boolean {
      if (!draft) return true;
      const key = `${account}:${draft}`;
      const current = entries.get(key);
      if (!current || current.phase === 'discarded') return false;
      const phase =
        outcome === 'unanswered' ? 'retrying' : outcome === 'refused' ? 'refused' : 'sent';
      entries.set(key, { ...current, id, phase, delivery: [...delivery] });
      return true;
    },
  };
}
