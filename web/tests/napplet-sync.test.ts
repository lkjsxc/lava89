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
// The device-local Timer namespace (IndexedDB) is outside happy-dom; each test sets what this device holds.
const local = vi.hoisted(() => ({
  items: 'unavailable' as [string, string][] | 'unavailable',
  reads: 0,
}));
vi.mock('../src/engine/napplet-storage.ts', () => ({
  builtinLocalShared: async () => {
    local.reads++;
    return local.items;
  },
}));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
  local.items = 'unavailable';
  local.reads = 0;
  vi.resetModules();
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

it('hands the retired Timer value to Clock once per account and never writes the Timer record', async () => {
  vi.stubGlobal('__NAPPLET_BUNDLE__', {
    clock: { event: { kind: 35129, pubkey: author, tags: [['d', 'clock']] } },
  });
  const { kv } = await import('../src/shared/storage.ts');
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
  const mock = createMockSync((message) => client.receive(message));
  const account = () => author;
  const timer = [35129, author, 'timer'];
  const saved = '{"v":1,"snd":[1,0],"timers":[],"alarms":[{"id":"a","u":1,"at":"07:00"}]}';
  kv.set(`napplet-shared:${author}:${JSON.stringify(timer)}`, {
    version: 1,
    manifest: timer,
    items: [['timer', saved]],
  });
  const coordinator = createRecordSync(client);
  registerNappletSync(coordinator, account);
  coordinator.session(author, true);
  await vi.advanceTimersByTimeAsync(0);
  const previous = vi.fn(async () => ({ items: [] as [string, string][] }));
  const storage = builtinSharedStorage(manifest, account, previous)!;
  expect(
    await storage({ operation: 'get', scope: 'shared', key: 'timer.adopted' }, signal),
  ).toEqual({ value: saved });
  // The Clock napplet merges the value and removes the key; it is not offered again.
  expect(
    await storage({ operation: 'remove', scope: 'shared', key: 'timer.adopted' }, signal),
  ).toEqual({});
  const again = builtinSharedStorage({ ...manifest, hash: '3'.repeat(64) }, account, previous)!;
  expect(await again({ operation: 'keys', scope: 'shared' }, signal)).toEqual({ keys: [] });
  await vi.advanceTimersByTimeAsync(60_100);
  const tags = messages.flatMap((m) =>
    m.t === 'sync.request' && m.operation.op === 'write' ? [m.operation.tag] : [],
  );
  expect(tags).toEqual(['lava89:napplet:clock']);
  coordinator.dispose();
});

it('merges a device-local Timer save with a newer synced item once, through two Clock launches', async () => {
  vi.stubGlobal('__NAPPLET_BUNDLE__', {
    clock: { event: { kind: 35129, pubkey: author, tags: [['d', 'clock']] } },
  });
  const { kv } = await import('../src/shared/storage.ts');
  const { builtinSharedStorage, registerNappletSync } = await import(
    '../src/engine/napplet-sync.ts'
  );
  vi.useFakeTimers();
  const client = createSyncClient({
    post: (message) => mock(message),
    listen() {},
    close() {},
  });
  const mock = createMockSync((message) => client.receive(message));
  const account = () => author;
  const timer = [35129, author, 'timer'];
  // Saved before sync on this device: a local-only alarm, an older copy of a shared alarm, a timer, sound off.
  local.items = [
    [
      'timer',
      JSON.stringify({
        v: 1,
        snd: [0, 5],
        timers: [{ id: 't', u: 3, name: 'Tea', dur: 60000, end: 9, done: 1 }],
        alarms: [
          { id: 'local', u: 2, at: '06:15', on: true },
          { id: 'shared', u: 2, name: 'old', at: '07:00' },
        ],
      }),
    ],
    ['other', 'kept'],
  ];
  // Synced from another device: a newer copy of the shared alarm and its own alarm.
  kv.set(`napplet-shared:${author}:${JSON.stringify(timer)}`, {
    version: 1,
    manifest: timer,
    items: [
      [
        'timer',
        JSON.stringify({
          v: 1,
          snd: [1, 1],
          timers: [],
          alarms: [
            { id: 'shared', u: 8, name: 'new', at: '07:30' },
            { id: 'synced', u: 9, at: '08:00' },
          ],
        }),
      ],
    ],
  });
  const coordinator = createRecordSync(client);
  registerNappletSync(coordinator, account);
  coordinator.session(author, true);
  await vi.advanceTimersByTimeAsync(0);
  const previous = vi.fn(async () => ({ items: [] as [string, string][] }));
  const first = builtinSharedStorage(manifest, account, previous)!;
  const got = await first({ operation: 'get', scope: 'shared', key: 'timer.adopted' }, signal);
  const handed = JSON.parse(got.value!);
  expect(handed.snd).toEqual([0, 5]);
  expect(handed.timers.map((x: { id: string }) => x.id)).toEqual(['t']);
  expect(handed.alarms).toEqual([
    { id: 'local', u: 2, at: '06:15', on: true },
    { id: 'shared', u: 8, name: 'new', at: '07:30' },
    { id: 'synced', u: 9, at: '08:00' },
  ]);
  expect(local.reads).toBe(1);
  // Clock merges the handed value under "timer", removes "timer.adopted", then the user deletes the local alarm.
  await first({ operation: 'set', scope: 'shared', key: 'timer', value: got.value! }, signal);
  await first({ operation: 'remove', scope: 'shared', key: 'timer.adopted' }, signal);
  // Second launch (a new artifact revision too): nothing is handed over again, the device-local save is not reread.
  const second = builtinSharedStorage({ ...manifest, hash: '3'.repeat(64) }, account, previous)!;
  expect(await second({ operation: 'keys', scope: 'shared' }, signal)).toEqual({ keys: ['timer'] });
  expect(await second({ operation: 'get', scope: 'shared', key: 'timer' }, signal)).toEqual({
    value: got.value,
  });
  expect(local.reads).toBe(1);
  coordinator.dispose();
});

it('retries an unreadable device-local Timer save on a later launch without repeating the synced hand-over', async () => {
  vi.stubGlobal('__NAPPLET_BUNDLE__', {
    clock: { event: { kind: 35129, pubkey: author, tags: [['d', 'clock']] } },
  });
  const { builtinSharedStorage, registerNappletSync } = await import(
    '../src/engine/napplet-sync.ts'
  );
  vi.useFakeTimers();
  const client = createSyncClient({ post: (message) => mock(message), listen() {}, close() {} });
  const mock = createMockSync((message) => client.receive(message));
  const account = () => author;
  const coordinator = createRecordSync(client);
  registerNappletSync(coordinator, account);
  coordinator.session(author, true);
  await vi.advanceTimersByTimeAsync(0);
  const previous = vi.fn(async () => ({ items: [] as [string, string][] }));
  const blocked = builtinSharedStorage(manifest, account, previous)!;
  expect(await blocked({ operation: 'keys', scope: 'shared' }, signal)).toEqual({ keys: [] });
  expect(await blocked({ operation: 'keys', scope: 'shared' }, signal)).toEqual({ keys: [] });
  expect(local.reads).toBe(1); // not retried within the same page load
  coordinator.dispose();
  const saved = '{"v":1,"snd":[1,0],"timers":[],"alarms":[{"id":"a","u":1,"at":"07:00"}]}';
  local.items = [['timer', saved]];
  vi.resetModules(); // a later launch
  const reloaded = await import('../src/engine/napplet-sync.ts');
  const relaunched = createRecordSync(client);
  reloaded.registerNappletSync(relaunched, account);
  relaunched.session(author, true);
  await vi.advanceTimersByTimeAsync(0);
  const later = reloaded.builtinSharedStorage(
    { ...manifest, hash: '3'.repeat(64) },
    account,
    previous,
  )!;
  expect(await later({ operation: 'get', scope: 'shared', key: 'timer.adopted' }, signal)).toEqual({
    value: saved,
  });
  expect(local.reads).toBe(2);
  relaunched.dispose();
});

it('binds a running napplet session to the account it opened under', async () => {
  vi.stubGlobal('__NAPPLET_BUNDLE__', {
    clock: { event: { kind: 35129, pubkey: author, tags: [['d', 'clock']] } },
  });
  const { builtinSharedStorage } = await import('../src/engine/napplet-sync.ts');
  let owner = 'A';
  const previous = async () => ({ items: [] as [string, string][] });
  const open = () => builtinSharedStorage(manifest, () => owner, previous)!;
  type Storage = ReturnType<typeof open>;
  const get = (storage: Storage) =>
    storage({ operation: 'get', key: 'timer', scope: 'shared' }, signal);
  const set = (storage: Storage, value: string) =>
    storage({ operation: 'set', key: 'timer', value, scope: 'shared' }, signal);
  const opened = open();
  expect(await set(opened, 'kept for A')).toEqual({});
  owner = 'B';
  // What the napplet still holds from A must not reach B's record, and B's must not reach it.
  expect(await set(opened, 'carried over')).toEqual({ error: 'closed' });
  expect(await get(opened)).toEqual({ error: 'closed' });
  expect(await get(open())).toEqual({ value: null });
  owner = 'A';
  expect(await get(open())).toEqual({ value: 'kept for A' });
});
