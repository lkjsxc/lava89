import { afterEach, expect, it, vi } from 'vitest';
import type { SyncClient, SyncReply } from '../src/engine/client-sync.ts';
import { createRecordSync } from '../src/engine/record-sync.ts';
import { createSignal } from '../src/shared/signal.ts';

afterEach(() => localStorage.clear());

it('releases launches after applying a read, a failed read, or opt-out', async () => {
  let answer: (reply: SyncReply) => void = () => {};
  const client = {
    status: createSignal({}),
    request: vi.fn(
      () =>
        new Promise<SyncReply>((resolve) => {
          answer = resolve;
        }),
    ),
    session: vi.fn(),
    cancel: vi.fn(),
    onRetry: () => () => {},
  } as unknown as SyncClient;
  const sync = createRecordSync(client);
  let current: unknown = { tabs: [] };
  const apply = vi.fn((value) => {
    current = value;
    return true;
  });
  sync.register('fixture', { snapshot: () => current, apply });
  sync.session('account', true);
  const open = vi.fn(() => current);
  const launch = sync.afterRead().then(open);
  await Promise.resolve();
  expect(open).not.toHaveBeenCalled();
  const remote = { tabs: ['thread'] };
  answer({ status: 'ok', records: [{ tag: 'fixture', at: 1, id: 'event', content: remote }] });
  await expect(launch).resolves.toEqual(remote);
  expect(apply).toHaveBeenCalledOnce();
  sync.suspend();
  sync.session('account', true);
  const failed = sync.afterRead().then(open);
  answer({ status: 'offline', records: [] });
  await expect(failed).resolves.toEqual(remote);
  sync.session('account', false);
  await expect(sync.afterRead()).resolves.toBeUndefined();
  sync.dispose();
});
