import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSyncClient } from '../src/engine/client-sync.ts';
import type { ToEngine } from '../src/engine/protocol.ts';
import { createRecordSync } from '../src/engine/record-sync.ts';
import { key, load } from '../src/engine/record-sync-meta.ts';
import { kv } from '../src/shared/storage.ts';
import { createWmStore } from '../src/wm/store.ts';
import { registerWmSync } from '../src/wm/sync.ts';
import { account, record, tag } from './sync-page.ts';

const other = 'b'.repeat(64);
const main = 'layout:main';
const second = main + ':2';
const pane = (id: string) => ({ type: 'pane', id, tabs: ['docs', 'home'], active: 'docs' });
const family = (id: string) => ({
  version: 1,
  presentation: 'local',
  layouts: [pane(id), pane(id + '-2'), ...Array(7).fill(null)],
});
const dispose: (() => void)[] = [];
const fire = (name: string) =>
  window.dispatchEvent(new StorageEvent('storage', { key: 'lkjstr:' + name }));
function open(owner = account) {
  const store = createWmStore('wide');
  const jobs: ToEngine[] = [];
  const client = createSyncClient({ post: (m) => jobs.push(m), listen() {}, close() {} });
  const sync = createRecordSync(client);
  registerWmSync(sync, store, 'wide');
  sync.session(owner, true);
  const close = () => {
    sync.dispose();
    store.dispose();
  };
  dispose.push(close);
  return {
    store,
    client,
    sync,
    close,
    jobs,
    read: async (id: string, at = 90) => {
      const req = jobs.findLast((m) => m.t === 'sync.request')!.req;
      client.receive({ t: 'sync.result', req, status: 'ok', records: [record(at, family(id))] });
      await vi.advanceTimersByTimeAsync(0);
    },
  };
}
beforeEach(() => {
  vi.useFakeTimers({ now: 100_000 });
});
afterEach(() => {
  for (const close of dispose.splice(0)) close();
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
});

it.each([false, true])(
  'restores nine slots when both metadata writes fail, cache written %s',
  async (cache) => {
    const a = open();
    await a.read('A');
    const persist = kv.persist;
    vi.spyOn(kv, 'persist').mockImplementation((name, v) =>
      name === key(account, tag) || name === 'wm:recovery:' + account + ':' + tag
        ? false
        : persist(name, v),
    );
    const set = kv.set;
    vi.spyOn(kv, 'set').mockImplementation((name, v) => {
      if (name === key(account, tag) || (!cache && (name === main || name.startsWith('wm:cache:'))))
        return;
      set(name, v);
    });
    a.store.save(main, pane('B'));
    expect(kv.get(main)).toEqual(pane(cache ? 'B' : 'A'));
    a.close();
    vi.restoreAllMocks();
    const b = open();
    expect(b.store.get(main)).toEqual(pane('B'));
    expect(b.store.get(second)).toEqual(pane('A-2'));
    expect(JSON.parse(load(account, tag).pending!).layouts).toEqual([
      pane('B'),
      ...family('A').layouts.slice(1),
    ]);
  },
);
it('returns failure without advancing the workspace cache on total quota refusal', async () => {
  const a = open();
  await a.read('A');
  vi.spyOn(kv, 'persist').mockReturnValue(false);
  expect(a.store.save(main, pane('B'))).toBe(false);
  expect(kv.get(main)).toEqual(pane('A'));
  expect(a.store.get(main)).toEqual(pane('B'));
  a.client.retry();
  await a.read('R', 95);
  expect(a.store.get(main)).toEqual(pane('B'));
  vi.restoreAllMocks();
  expect(a.store.save(main, pane('B'))).toBe(true);
  expect(open().store.get(main)).toEqual(pane('B'));
});
it('retains an edit that races a sibling between applying and committing its clean read', async () => {
  const a = open();
  await a.read('A');
  const b = open();
  const persist = kv.persist;
  let injected = false;
  vi.spyOn(kv, 'persist').mockImplementation((name, value) => {
    if (!injected && name === key(account, tag)) {
      injected = true;
      a.store.save(main, pane('B'));
    }
    return persist(name, value);
  });
  await b.read('R', 96);
  expect(injected).toBe(true);
  fire(main);
  for (const store of [a.store, b.store, open().store]) {
    expect(store.get(main)).toEqual(pane('B'));
    expect(store.get(second)).toEqual(pane('A-2'));
  }
  expect(load(account, tag)).toMatchObject({ at: 96 });
});
it('ignores foreign caches before the next full-family snapshot', async () => {
  const a = open();
  await a.read('A');
  const b = open(other);
  await b.read('B');
  fire(main);
  fire(second);
  fire(key(other, tag));
  expect(a.store.get(main)).toEqual(pane('A'));
  a.store.save(main, pane('C'));
  expect(JSON.parse(load(account, tag).pending!).layouts[1]).toEqual(pane('A-2'));
  expect(load(other, tag).pending).toBeUndefined();
});
it('fences a held divider and programmatic initialization during an account transition', async () => {
  const b = open(other);
  await b.read('B');
  const a = open();
  await a.read('A');
  a.store.space('main', 1).watch(vi.fn());
  let release: (() => void) | undefined;
  release = a.store.gesture.begin('resize', () => release?.());
  const peer = open();
  peer.store.save(main, pane('sibling'));
  fire(main);
  fire('wm:commit:' + account + ':' + tag + ':tree');
  a.sync.suspend(other);
  a.store.save(main, pane('initial'));
  a.sync.session(other, true);
  release?.();
  await vi.advanceTimersByTimeAsync(0);
  expect(a.store.get(main)).toEqual(pane('B'));
  expect(load(other, tag).pending).toBeUndefined();
  expect(JSON.parse(load(account, tag).pending!).layouts[0]).toEqual(pane('sibling'));
});

it('checks the token again if a newer edit arrives during proposal persistence', async () => {
  const a = open();
  await a.read('A');
  const b = open();
  await b.read('A');
  a.store.save(main, pane('B'));
  await vi.advanceTimersByTimeAsync(60_000);
  const req = a.jobs.findLast((m) => m.t === 'sync.request')!.req;
  const persist = kv.persist;
  let injected = false;
  vi.spyOn(kv, 'persist').mockImplementation((name, value) => {
    if (!injected && name === key(account, tag)) {
      injected = true;
      b.store.save(main, pane('C'));
    }
    return persist(name, value);
  });
  const { at, id } = record(165, 'proposal');
  a.client.receive({ t: 'sync.proposed', req, at, id });
  await vi.advanceTimersByTimeAsync(0);
  expect(injected).toBe(true);
  expect(a.jobs.at(-1)).toEqual({ t: 'sync.persisted', req, id, saved: false });
  expect(open().store.get(main)).toEqual(pane('C'));
  expect(load(account, tag).proposal).toEqual({ at, id });
});
