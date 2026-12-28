import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { supportsActionWindows } from '../src/engine/action-window-types.ts';
import { createActionRequests } from '../src/engine/client-actions.ts';
import type { Action, ToEngine } from '../src/engine/protocol.ts';
import { readPublicSnapshot, snapshotIdentity } from '../src/engine/public-snapshot-store.ts';
import { PUBLIC_SNAPSHOT_FLUSH_MS } from '../src/engine/public-snapshots.ts';
import { h } from '../src/shared/h.ts';
import { createSignal } from '../src/shared/signal.ts';
import { mountActionWindows } from '../src/views/action-window.ts';
import { toast } from '../src/views/parts.ts';
import { harness, note, query, savePublic } from './public-snapshots-support.ts';

const account = 'a'.repeat(64);
const action: Action = { a: 'mute', as: account, target: { k: 'word', word: 'quiet' }, on: true };
function requests(version = 30, engine = 'rust-wasm-shared') {
  const post = vi.fn<(msg: ToEngine) => void>();
  let serial = 0;
  const actions = createActionRequests(
    { post, close: vi.fn(), listen: vi.fn() },
    () => String(++serial),
    vi.fn(),
    vi.fn(),
    () => supportsActionWindows({ engine, version }),
  );
  const pending = (req = '1') =>
    actions.windowUpdate({
      t: 'action.window',
      phase: 'pending',
      req,
      account,
      deadline: Date.now() + 12000,
      label: { verb: 'mute', target: 'quiet' },
    });
  return { actions, post, pending };
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

it('waits for the Worker to acknowledge cancel and shows its notice for two seconds', async () => {
  const { actions, post, pending } = requests();
  const result = actions.act(action);
  expect(post).toHaveBeenLastCalledWith(
    { t: 'action.window', op: 'stage', req: '1', action },
    undefined,
  );
  pending();
  actions.windows.cancel('1');
  expect(post).toHaveBeenLastCalledWith({ t: 'action.window', op: 'cancel', req: '1' });
  expect(actions.windows.rows.get()[0]?.phase).toBe('pending');
  actions.windowUpdate({ t: 'action.window', req: '1', phase: 'cancelled' });
  actions.result({ t: 'result', req: '1', ok: false, error: { code: 'cancelled' } });
  expect((await result).windowManaged).toBe(true);
  await vi.advanceTimersByTimeAsync(1999);
  expect(actions.windows.rows.get()[0]?.phase).toBe('cancelled');
  await vi.advanceTimersByTimeAsync(1);
  expect(actions.windows.rows.get()).toHaveLength(0);
  actions.dispose();
});

it('keeps the captured author and original signed event on Retry', async () => {
  const { actions, post, pending } = requests();
  const result = actions.act(action);
  pending();
  actions.windowUpdate({ t: 'action.window', req: '1', phase: 'sending' });
  const id = 'b'.repeat(64);
  actions.result({ t: 'result', req: '1', ok: false, id, error: { code: 'rejected' } });
  expect((await result).windowManaged).toBe(true);
  actions.windows.retry('1');
  expect(post).toHaveBeenLastCalledWith(
    { t: 'action.window', op: 'retry', req: '2', as: account, id },
    undefined,
  );
  // Success is said, with the relays that hold it, and for the account that made it; then the notice goes.
  actions.result({
    t: 'result',
    req: '2',
    ok: true,
    id,
    delivery: [
      { url: 'wss://a.example', state: 'ok' },
      { url: 'wss://b.example', state: 'failed' },
    ],
  });
  expect(actions.windows.rows.get()[0]).toMatchObject({ phase: 'saved', relays: 1, account });
  await vi.advanceTimersByTimeAsync(3000);
  expect(actions.windows.rows.get()).toHaveLength(0);
  actions.dispose();
});

it('keeps why a change failed until it is closed, or until the same thing is done again', () => {
  const { actions, pending } = requests();
  const phases = () => actions.windows.rows.get().map((row) => row.phase);
  const fail = (req: string) => {
    pending(req);
    actions.result({ t: 'result', req, ok: false, error: { code: 'rejected', message: 'slow' } });
  };
  void actions.act(action);
  fail('1');
  expect(actions.windows.rows.get()[0]).toMatchObject({
    phase: 'failed',
    error: { code: 'rejected', message: 'slow' },
  });
  // Something else leaves it alone; the same word again, either way, takes its place.
  void actions.act({ ...action, target: { k: 'word', word: 'other' } });
  pending('2');
  expect(phases()).toEqual(['pending', 'failed']);
  void actions.act({ ...action, on: false });
  expect(phases()).toEqual(['pending']);
  fail('2');
  actions.windows.dismiss('2');
  expect(phases()).toEqual([]);
  actions.dispose();
});

it('sends immediate actions with legacy and mock Workers, and for reactions', () => {
  for (const fallback of [requests(29), requests(30, 'mock')]) {
    void fallback.actions.act(action);
    expect(fallback.post).toHaveBeenLastCalledWith({ t: 'act', req: '1', action }, undefined);
    fallback.actions.dispose();
  }
  const { actions, post } = requests();
  const reaction = {
    a: 'publish',
    as: account,
    what: { k: 'reaction', id: account, emoji: '+' },
  } as const;
  void actions.act(reaction);
  expect(post).toHaveBeenLastCalledWith({ t: 'act', req: '1', action: reaction }, undefined);
  actions.dispose();
});

it('replays committed rows while pending edits affect ordinary and same-query scoped windows', async () => {
  const kept = note();
  const provisional = note('2'.repeat(64), 'Pending row');
  await savePublic([kept]);
  const ordinary = harness();
  ordinary.open();
  ordinary.emit({ t: 'cache.policy', sub: 'one', allow: true });
  ordinary.rows([kept]);
  ordinary.emit({ t: 'action.window', phase: 'snapshot', hold: true });
  ordinary.emit({
    t: 'patch',
    sub: 'one',
    ops: [
      { op: 'remove', key: kept.key },
      { op: 'insert', before: null, rows: [provisional] },
    ],
  });
  const scoped = harness();
  scoped.open(query);
  scoped.transport.post({ t: 'window', sub: 'one', anchor: { at: 500 }, before: 0, after: 60 });
  scoped.emit({ t: 'action.window', phase: 'snapshot', hold: true });
  scoped.emit({ t: 'cache.policy', sub: 'one', allow: true });
  scoped.rows([{ ...provisional, readingAt: 500 }]);
  await vi.advanceTimersByTimeAsync(PUBLIC_SNAPSHOT_FLUSH_MS + 1);
  expect(scoped.messages.at(-1)).toMatchObject({
    t: 'rows',
    rows: [{ ...provisional, readingAt: 500 }],
  });
  expect(readPublicSnapshot(snapshotIdentity(query, 'en', true), 'top')?.rows).toEqual([kept]);
  ordinary.rows([kept]);
  ordinary.emit({ t: 'action.window', phase: 'snapshot', hold: false });
  scoped.emit({ t: 'action.window', phase: 'snapshot', hold: false });
  await vi.advanceTimersByTimeAsync(PUBLIC_SNAPSHOT_FLUSH_MS + 1);
  ordinary.transport.close();
  scoped.transport.close();
  const replay = harness();
  replay.open();
  await vi.advanceTimersByTimeAsync(0);
  expect(replay.messages.find((msg) => msg.t === 'rows')).toMatchObject({ rows: [kept] });
  replay.transport.close();
});

it('keeps ordinary toasts visible when there are no staged actions', () => {
  const { actions } = requests();
  const layer = h('div');
  const root = h('div');
  const dispose = mountActionWindows(
    { layer, root },
    {
      accounts: createSignal({ accounts: [] }),
      actionWindows: actions.windows,
    },
  );
  expect(layer.children).toHaveLength(0);
  const dismiss = toast(layer, 'Ordinary notice');
  const notice = layer.querySelector('.toasts .toast');
  expect(notice?.textContent).toBe('Ordinary notice');
  expect(notice?.closest('[hidden]')).toBeNull();
  dismiss();
  dispose();
  actions.dispose();
});
