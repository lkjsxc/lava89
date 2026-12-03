import { describe, expect, it, vi } from 'vitest';
import type { ActResult } from '../src/engine/client.ts';
import {
  countActionPending,
  sendCountAction,
  withCountActions,
} from '../src/views/count-actions.ts';
import { parseClosed } from '../src/wm/closed.ts';

describe('undo', () => {
  it('the stored list of closed tabs keeps only what can be opened', () => {
    const ok = { kind: 'thread', state: { id: 'x' }, pane: 'p1', index: 1 };
    expect(parseClosed([ok, { ...ok, kind: 'gone' }, { ...ok, index: -1 }, null, 3])).toEqual([
      { ...ok, id: 'old.0' },
    ]);
    expect(parseClosed([{ ...ok, id: 'k', batch: 'b' }])).toEqual([{ ...ok, id: 'k', batch: 'b' }]);
    expect(parseClosed('x')).toEqual([]);
  });
});

it('publishes immediately and counts once until the engine answers', async () => {
  const row = {
    id: 'n1',
    mine: { reposted: false },
    counts: { reposts: 2, reactions: 1 },
    reactions: [{ emoji: '+', count: 1, mine: false }],
  };
  let finish!: (result: ActResult) => void;
  const reply = new Promise<ActResult>((resolve) => (finish = resolve));
  const send = vi.fn(() => reply);
  const done = vi.fn();
  const reaction = { k: 'reaction', emoji: '❤️' } as const;
  const press = sendCountAction('me', row.id, reaction, send, done);
  expect(send).toHaveBeenCalledOnce();
  expect(countActionPending('me', row.id, reaction)).toBe(true);
  await sendCountAction('me', row.id, { k: 'reaction', emoji: '+' }, send, done, true);
  expect(send).toHaveBeenCalledOnce();
  const shown = withCountActions(row, 'me');
  expect(shown.counts.reactions).toBe(2);
  expect(shown.reactions).toMatchObject([{ emoji: '+', count: 2, mine: true }]);
  expect(withCountActions(shown, 'me')).toBe(shown);
  expect(withCountActions(row, 'other')).toBe(row);
  finish({ t: 'result', req: '1', ok: false, error: { code: 'rejected' } });
  await press;
  expect(withCountActions(row, 'me')).toBe(row);
  expect(countActionPending('me', row.id, reaction)).toBe(false);
  expect(done).toHaveBeenCalledWith(expect.objectContaining({ ok: false }));
});
