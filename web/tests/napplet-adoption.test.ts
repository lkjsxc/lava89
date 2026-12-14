import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSyncClient } from '../src/engine/client-sync.ts';
import type { SharedItem } from '../src/engine/napplet-storage.ts';
import type { NappletManifest, SyncRecord, ToEngine } from '../src/engine/protocol.ts';

const author = 'a'.repeat(64);
const clock = { kind: 35129, author, identifier: 'clock' } as NappletManifest;
const manifest = (name: string) => [35129, author, name];
const tag = (name: string) => `lava89:napplet:${name}`;
const migrated = (name: string) =>
  `lkjstr:napplet-shared-migrated:${JSON.stringify(manifest(name))}`;
const adopted = (owner: string) =>
  `lkjstr:napplet-shared-adopted:${owner}:${JSON.stringify(manifest('clock'))}`;
const saved = (name: string, owner: string) =>
  `lkjstr:napplet-shared:${owner}:${JSON.stringify(manifest(name))}`;
const journal = `lkjstr:sync:A:${tag('clock')}`;
const handover = 'timer.adopted';
const live = (id: string, u: number) => ({ id, u, at: '07:00' });
const removed = { id: 'shared', u: 9, del: 1 };
const timer = (alarms: unknown[], snd = [1, 0]) =>
  JSON.stringify({ v: 1, alarms, timers: [], snd });
const old = timer([live('shared', 1)]);
const local = timer([live('local', 2), live('shared', 2)], [0, 10]);
const remote = timer([live('remote', 8), removed], [1, 5]);
const combined = [live('local', 2), live('remote', 8), removed];
const existing = timer([live('existing', 3)], [0, 12]);
const record = (value: string, at = 2, name = 'timer'): SyncRecord => ({
  tag: tag(name),
  id: `revision-${at}`,
  at,
  content: { version: 1, manifest: manifest(name), items: [['timer', value]] },
});

const localRead = vi.hoisted(() => vi.fn<() => Promise<SharedItem[] | 'unavailable'>>());
vi.mock('../src/engine/napplet-storage.ts', () => ({ builtinLocalShared: localRead }));
const disk = new Map<string, string>();
let refuse: (key: string, raw: string) => boolean;
let dispose: (() => void) | undefined;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('__NAPPLET_BUNDLE__', {
    clock: { event: { kind: 35129, pubkey: author, tags: [['d', 'clock']] } },
  });
  refuse = () => false;
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => disk.get(key) ?? null,
    setItem(key: string, raw: string) {
      if (refuse(key, raw)) throw new Error('quota');
      disk.set(key, raw);
    },
    removeItem: (key: string) => disk.delete(key),
  });
  disk.set(migrated('clock'), 'true');
  localRead.mockReset().mockResolvedValue([]);
});
afterEach(() => {
  dispose?.();
  disk.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function delayLocalRead() {
  let release!: (items: SharedItem[]) => void;
  localRead.mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve;
    }),
  );
  return release;
}

// A restart keeps only successful storage writes. In particular it discards kv's memory fallback.
async function page(owner = 'A', enabled = true) {
  dispose?.();
  vi.resetModules();
  const { createRecordSync } = await import('../src/engine/record-sync.ts');
  const { registerNappletSync, builtinSharedStorage } = await import(
    '../src/engine/napplet-sync.ts'
  );
  const reads: string[] = [];
  const writes: string[] = [];
  const client = createSyncClient({
    post(message: ToEngine) {
      if (message.t !== 'sync.request') return;
      if (message.operation.op === 'read') reads.push(message.req);
      else writes.push(message.operation.tag);
    },
    listen() {},
    close() {},
  });
  const coordinator = createRecordSync(client);
  dispose = coordinator.dispose;
  const account = () => owner;
  registerNappletSync(coordinator, account);
  const storage = builtinSharedStorage(clock, account, async () => ({ items: [] }))!;
  const signal = new AbortController().signal;
  const session = (next: string, on: boolean) => {
    owner = next;
    coordinator.session(next, on);
  };
  session(owner, enabled);
  return {
    session,
    writes,
    retry: client.retry,
    async reply(status: string, ...records: SyncRecord[]) {
      const req = reads.pop()!;
      expect(req).toBeDefined();
      client.receive({ t: 'sync.result', req, status, records });
      await coordinator.afterRead();
    },
    get: (key = handover) => storage({ operation: 'get', key, scope: 'shared' }, signal),
    async consume(value: string) {
      expect(
        await storage({ operation: 'set', key: 'timer', value, scope: 'shared' }, signal),
      ).toEqual({});
      expect(
        await storage({ operation: 'remove', key: handover, scope: 'shared' }, signal),
      ).toEqual({});
    },
  };
}

it('uses the latest source after the first local read and never replays a consumed handover', async () => {
  const release = delayLocalRead();
  const first = await page();
  await first.reply('ok', record(old, 1));
  const pending = first.get();
  await vi.advanceTimersByTimeAsync(0);
  expect(localRead).toHaveBeenCalledOnce();
  first.retry();
  await first.reply('ok', record(remote));
  release([['timer', local]]);
  const got = await pending;
  expect(JSON.parse(got.value!)).toEqual({ v: 1, timers: [], alarms: combined, snd: [0, 10] });
  await first.consume(got.value!);
  const again = await page();
  await again.reply('ok', record(old, 1));
  expect(await again.get()).toEqual({ value: null });
  expect(await again.get('timer')).toEqual(got);
  expect(JSON.parse(disk.get(saved('timer', 'A'))!)).toEqual(record(remote).content);
  expect(localRead).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(60_100);
  expect(again.writes).toEqual([tag('clock')]);
});

it.each(['offline', 'ok', 'disabled', 'timeout'])(
  'accepts the first complete Timer after a %s launch',
  async (mode) => {
    if (mode === 'offline') disk.set(adopted('A'), 'true'); // older completion has no revision
    const first = await page('A', mode !== 'disabled');
    if (mode === 'offline') await first.reply(mode, record(old, 1));
    else if (mode === 'ok') await first.reply(mode);
    const pending = first.get();
    if (mode === 'timeout') await vi.advanceTimersByTimeAsync(8001);
    expect(await pending).toEqual({ value: null });
    if (mode === 'disabled') first.session('A', true);
    else if (mode !== 'timeout') first.retry();
    await first.reply('ok', record(remote));
    expect(await first.get()).toEqual({ value: remote });
    const again = await page();
    await again.reply('ok');
    expect(await again.get()).toEqual({ value: remote });
    expect(localRead).toHaveBeenCalledOnce();
  },
);

it('does not consume a newer source between the recipient read and removal', async () => {
  localRead.mockResolvedValue([['timer', local]]);
  const first = await page();
  await first.reply('ok', record(old, 1));
  const initial = await first.get();
  expect(JSON.parse(initial.value!).alarms).toEqual([live('shared', 2), live('local', 2)]);
  first.retry();
  await first.reply('ok', record(remote));
  await first.consume(initial.value!);
  const again = await page();
  await again.reply('ok');
  expect(await again.get()).toEqual({ value: remote });
  expect(await again.get('timer')).toEqual(initial);
  expect(localRead).toHaveBeenCalledOnce();
});

it('closes an old launch waiter before it can mark or write either account', async () => {
  disk.set(migrated('timer'), 'true');
  const first = await page();
  const pending = first.get();
  first.session('B', false);
  expect(await pending).toEqual({ error: 'closed' });
  expect(disk.has(adopted('A'))).toBe(false);
  expect(disk.has(adopted('B'))).toBe(false);
  expect(await first.get()).toEqual({ error: 'closed' });
  const again = await page();
  await again.reply('ok', record(remote));
  expect(await again.get()).toEqual({ value: remote });
  expect(disk.has(saved('clock', 'B'))).toBe(false);
});

it('rejects a local read from an earlier session of the same owner', async () => {
  const release = delayLocalRead();
  const first = await page();
  const prior = record(existing, 4, 'clock');
  await first.reply('ok', prior, record(remote));
  const pending = first.get();
  await vi.advanceTimersByTimeAsync(0);
  expect(localRead).toHaveBeenCalledOnce();
  first.session('B', false);
  first.session('A', false);
  release([['timer', local]]);
  expect(await pending).toEqual({ error: 'closed' });
  expect(disk.has(migrated('timer'))).toBe(false);
  expect(disk.has(adopted('A'))).toBe(false);
  expect(JSON.parse(disk.get(saved('clock', 'A'))!)).toEqual(prior.content);
  localRead.mockResolvedValue([['timer', local]]);
  const second = await page('B', false);
  expect(await second.get()).toEqual({ value: local });
  const again = await page('A', false);
  expect(await again.get()).toEqual({ value: remote });
});

it.each(['journal', 'device', 'account'])(
  'recovers exact items after an interrupted %s write',
  async (fault) => {
    localRead.mockResolvedValue([['timer', local]]);
    const first = await page();
    await first.reply('ok', record(existing, 4, 'clock'), record(remote));
    refuse = (key, raw) =>
      fault === 'journal'
        ? key === journal && Boolean(JSON.parse(raw).pending)
        : key === (fault === 'device' ? migrated('timer') : adopted('A'));
    expect(await first.get()).toEqual({ error: 'storage-quota' });
    expect(disk.has(adopted('A'))).toBe(false);
    if (fault !== 'account') expect(disk.has(migrated('timer'))).toBe(false);
    if (fault === 'journal') {
      // An identical retry cannot treat the coordinator's in-memory snapshot as a receipt.
      expect(await first.get()).toEqual({ error: 'storage-quota' });
      expect(JSON.parse(disk.get(journal)!).pending).toBeUndefined();
    }
    refuse = () => false;
    const again = await page();
    await again.reply('ok');
    const got = await again.get();
    expect(JSON.parse(got.value!)).toEqual({ v: 1, timers: [], alarms: combined, snd: [0, 10] });
    expect(await again.get('timer')).toEqual({ value: existing });
    const restored = await page();
    await restored.reply('ok', record(old, 1));
    expect(await restored.get()).toEqual(got);
    expect(await restored.get('timer')).toEqual({ value: existing });
    expect(JSON.parse(disk.get(saved('timer', 'A'))!)).toEqual(record(remote).content);
  },
);

it('retains a pending pre-retirement Timer edit without publishing it even on page hide', async () => {
  const pending = JSON.stringify(record(local).content);
  disk.set(`lkjstr:sync:A:${tag('timer')}`, JSON.stringify({ pending }));
  const first = await page();
  await first.reply('ok', record(remote));
  const again = await page();
  await again.reply('ok');
  expect(JSON.parse((await again.get()).value!).alarms).toEqual(combined);
  await vi.advanceTimersByTimeAsync(60_100);
  window.dispatchEvent(new Event('pagehide'));
  expect(first.writes).toEqual([]);
  expect(again.writes).toEqual([tag('clock')]);
  expect(JSON.parse(disk.get(saved('timer', 'A'))!)).toEqual(record(local).content);
});

it('merges a later revision with an unconsumed handover and keeps the deletion on a tie', async () => {
  const first = await page();
  const earlier = timer([live('shared', 9), live('local', 2)], [0, 10]);
  await first.reply('ok', { ...record(earlier), id: 'z' });
  expect(await first.get()).toEqual({ value: earlier });
  first.retry();
  await first.reply('ok', record(remote));
  const got = await first.get();
  expect(JSON.parse(got.value!)).toEqual({ v: 1, timers: [], alarms: combined, snd: [0, 10] });
  const again = await page();
  await again.reply('ok', { ...record(earlier), id: 'z' });
  expect(await again.get()).toEqual(got);
});

it('does not claim a handover that cannot fit in the bounded journal', async () => {
  // A legal small shared value can expand past 32 KiB in canonical JSON.
  disk.set(
    saved('clock', 'A'),
    JSON.stringify({
      version: 1,
      manifest: manifest('clock'),
      items: [['other', '\u0001'.repeat(5500)]],
    }),
  );
  const first = await page();
  await first.reply('ok', record(remote));
  expect(await first.get()).toEqual({ error: 'storage-quota' });
  expect(disk.has(adopted('A'))).toBe(false);
  expect(disk.has(migrated('timer'))).toBe(false);
  window.dispatchEvent(new Event('pagehide'));
  expect(first.writes).toEqual([]);
});
