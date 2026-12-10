import { describe, expect, it, vi } from 'vitest';
import type { ActResult } from '../src/engine/client.ts';
import { UNDO_MS } from '../src/shared/undo.ts';
import {
  cancelHeldCountAction,
  countActionInFlight,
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
  const shown = withCountActions(row, 'me');
  expect(shown.counts.reactions).toBe(2);
  expect(shown.reactions).toMatchObject([{ emoji: '+', count: 2, mine: true }]);
  expect(withCountActions(shown, 'me')).toBe(shown);
  expect(withCountActions(row, 'other')).toBe(row);
  // Taken back while it is being sent: nothing more is sent yet, and the row shows what the reader asked for.
  await sendCountAction('me', row.id, { k: 'reaction', emoji: '+' }, send, done, true);
  expect(send).toHaveBeenCalledOnce();
  expect(withCountActions(row, 'me')).toBe(row);
  // Pressed again before the answer: the take-back is forgotten.
  await sendCountAction('me', row.id, reaction, send, done);
  expect(send).toHaveBeenCalledOnce();
  expect(withCountActions(row, 'me').counts.reactions).toBe(2);
  await sendCountAction('me', row.id, reaction, send, done, true);
  finish({ t: 'result', req: '1', ok: false, error: { code: 'rejected' } });
  await press;
  expect(withCountActions(row, 'me')).toBe(row);
  expect(countActionPending('me', row.id, reaction)).toBe(false);
  expect(done).toHaveBeenCalledWith(expect.objectContaining({ ok: false }));
  // A refused reaction leaves nothing to take back.
  expect(send).toHaveBeenCalledOnce();
});

it('sends a take-back pressed while the reaction was being sent once the reaction is accepted', async () => {
  let finish!: (result: ActResult) => void;
  const reply = new Promise<ActResult>((resolve) => (finish = resolve));
  const sent: string[] = [];
  const send = (what: string) => () => (sent.push(what), reply);
  const done = vi.fn();
  const reaction = { k: 'reaction', emoji: '⭐' } as const;
  const press = sendCountAction('me', 'n2', reaction, send('reaction'), done);
  await sendCountAction('me', 'n2', reaction, send('delete'), done, true);
  await sendCountAction('me', 'n2', reaction, send('delete again'), done, true);
  expect(sent).toEqual(['reaction']);
  finish({ t: 'result', req: '1', ok: true });
  await press;
  expect(sent).toEqual(['reaction', 'delete']);
  expect(done).toHaveBeenCalledTimes(2);
  expect(countActionPending('me', 'n2', reaction)).toBe(false);
});

it('takes back a held repost only for the account that pressed it', async () => {
  vi.useFakeTimers();
  try {
    const repost = { k: 'repost' } as const;
    const send = vi.fn(async (): Promise<ActResult> => ({ t: 'result', req: '1', ok: true }));
    const done = vi.fn();
    const withdraw = vi.fn();
    const offerUndo = vi.fn(() => withdraw);
    const first = sendCountAction('me', 'note', repost, send, done, false, offerUndo);
    const other = sendCountAction('other', 'note', repost, send, done, false, offerUndo);
    expect(offerUndo).toHaveBeenCalledTimes(2);
    expect(countActionPending('me', 'note', repost)).toBe(true);
    expect(countActionInFlight('me', 'note', repost)).toBe(false);
    expect(cancelHeldCountAction('stranger', 'note', repost)).toBe(false);
    await vi.advanceTimersByTimeAsync(UNDO_MS - 1);
    expect(send).not.toHaveBeenCalled();
    await sendCountAction('me', 'note', repost, send, done, true);
    await first;
    expect(countActionPending('me', 'note', repost)).toBe(false);
    expect(countActionPending('other', 'note', repost)).toBe(true);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await other;
    expect(withdraw).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledOnce();
    expect(done).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
