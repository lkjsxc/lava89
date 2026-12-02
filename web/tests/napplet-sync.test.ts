import { afterEach, expect, it, vi } from 'vitest';
import { createSyncClient } from '../src/engine/client-sync.ts';
import { createMockSync } from '../src/engine/mock/sync.ts';
import type { NappletManifest, ToEngine } from '../src/engine/protocol.ts';
import { createRecordSync } from '../src/engine/record-sync.ts';

const author = 'a'.repeat(64);
const manifest = {
  kind: 35129,
  author,
  identifier: 'clock',
  id: '1'.repeat(64),
  hash: '2'.repeat(64),
} as NappletManifest;
const signal = new AbortController().signal;
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});
it('uses the mock sync transport and preserves shared values across verified artifact revisions', async () => {
  vi.stubGlobal('__NAPPLET_BUNDLE__', {
    clock: { event: { kind: 35129, pubkey: author, tags: [['d', 'clock']] } },
  });
  const { builtinSharedStorage, registerNappletSync } = await import(
    '../src/engine/napplet-sync.ts'
  );
  vi.useFakeTimers();
  const messages: ToEngine[] = [];
  const client = createSyncClient({
    post(message) {
      messages.push(message);
      mock(message);
    },
    listen() {},
    close() {},
  });
  const mock = createMockSync((message) => {
    client.receive(message);
  });
  const account = () => author;
  const previous = vi.fn(async () => ({ items: [['old', 'legacy']] as [string, string][] }));
  let coordinator = createRecordSync(client);
  registerNappletSync(coordinator, account);
  coordinator.session(author, true);
  await vi.advanceTimersByTimeAsync(0);
  const storage = builtinSharedStorage(manifest, account, previous)!;
  expect(await storage({ operation: 'get', scope: 'shared', key: 'old' }, signal)).toEqual({
    value: 'legacy',
  });
  for (let i = 0; i < 10; i++)
    expect(
      await storage({ operation: 'set', scope: 'shared', key: 'value', value: String(i) }, signal),
    ).toEqual({});
  const updated = builtinSharedStorage({ ...manifest, hash: '3'.repeat(64) }, account, previous)!;
  expect(await updated({ operation: 'get', scope: 'shared', key: 'value' }, signal)).toEqual({
    value: '9',
  });
  expect(
    builtinSharedStorage({ ...manifest, author: 'b'.repeat(64) }, account, previous),
  ).toBeUndefined();
  expect(
    await updated(
      { operation: 'set', scope: 'shared', key: 'too-large', value: 'x'.repeat(16384) },
      signal,
    ),
  ).toEqual({ error: 'storage-quota' });
  await vi.advanceTimersByTimeAsync(60_100);
  const writes = () => messages.filter((m) => m.t === 'sync.request' && m.operation.op === 'write');
  expect(writes()).toHaveLength(1);
  coordinator.dispose();
  localStorage.clear();
  coordinator = createRecordSync(client);
  registerNappletSync(coordinator, account);
  coordinator.session(author, true);
  await vi.advanceTimersByTimeAsync(0);
  expect(await updated({ operation: 'get', scope: 'shared', key: 'value' }, signal)).toEqual({
    value: '9',
  });
  expect(previous).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(60_100);
  expect(writes()).toHaveLength(1);
  coordinator.dispose();
});
