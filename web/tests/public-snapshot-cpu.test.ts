import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readPublicSnapshot, snapshotIdentity } from '../src/engine/public-snapshot-store.ts';
import { PUBLIC_SNAPSHOT_FLUSH_MS } from '../src/engine/public-snapshots.ts';
import { harness, note, query } from './public-snapshots-support.ts';

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
});

it('coalesces continuous live public captures without delaying paint or revocation', async () => {
  const h = harness();
  const key = snapshotIdentity(query, 'en', true);
  const writes = vi.spyOn(Storage.prototype, 'setItem');
  const captures = () =>
    writes.mock.calls.filter(([key]) => key.startsWith('lkjstr:public-view:1:')).length;
  h.open();
  h.emit({ t: 'cache.policy', sub: 'one', allow: true });
  // An unchanged empty reconciliation is not a capture trigger.
  h.emit({
    t: 'cache.reconcile',
    sub: 'one',
    removedKeys: [],
    invalidProfileIds: [],
    removedQuoteIds: [],
  });
  for (let i = 1; i <= 10; i++) {
    const latest = note(String(i).padStart(64, '0'));
    h.rows([latest]);
    expect(h.messages.at(-1)).toMatchObject({ t: 'rows', rows: [latest] });
    await vi.advanceTimersByTimeAsync(100);
  }
  expect(captures()).toBe(2); // top and current window, once for the ten updates.
  const latest = note('f'.repeat(64));
  h.rows([latest]);
  expect(h.messages.at(-1)).toMatchObject({ t: 'rows', rows: [latest] });
  expect(captures()).toBe(2);
  h.transport.post({ t: 'close', sub: 'one' });
  expect(captures()).toBe(4);
  expect(readPublicSnapshot(key, 'top')?.rows[0]?.key).toBe(latest.key);
  h.open();
  h.emit({ t: 'cache.policy', sub: 'one', allow: false });
  expect(readPublicSnapshot(key, 'top')).toBeUndefined();
  await vi.advanceTimersByTimeAsync(PUBLIC_SNAPSHOT_FLUSH_MS);
  expect(readPublicSnapshot(key, 'top')).toBeUndefined();
  h.transport.close();
});
