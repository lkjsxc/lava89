import { expect, it, vi } from 'vitest';
import { createNoteOutbox } from '../src/engine/client-note-outbox.ts';

it('routes one draft key by account and waits for committed evidence', () => {
  const outbox = createNoteOutbox({ post() {}, listen() {}, close() {} });
  const key = crypto.randomUUID();
  const a = vi.fn();
  const b = vi.fn();
  const one = {
    key,
    account: 'a'.repeat(64),
    id: '1'.repeat(64),
    phase: 'sending' as const,
    attempts: 1,
    delivery: [],
  };
  const two = { ...one, account: 'b'.repeat(64), id: '2'.repeat(64) };
  try {
    const stop = outbox.watch(one.account, key, a);
    outbox.watch(two.account, key, b);
    outbox.receive({
      t: 'note.outbox',
      keys: [key],
      statuses: [{ ...one, committed: false }, two],
    });
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledWith(two);
    outbox.receive({ t: 'note.outbox', keys: [key], statuses: [two, one] });
    expect(a).toHaveBeenCalledWith(one);
    expect(b).toHaveBeenLastCalledWith(two);
    stop();
    outbox.receive({ t: 'note.outbox', keys: [key], statuses: [two] });
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(3);
  } finally {
    outbox.dispose();
  }
});
