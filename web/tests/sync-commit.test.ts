import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSyncClient } from '../src/engine/client-sync.ts';
import type { ToEngine } from '../src/engine/protocol.ts';
import { createRecordSync } from '../src/engine/record-sync.ts';
import { key, load } from '../src/engine/record-sync-meta.ts';
import { kv } from '../src/shared/storage.ts';
import { loadViewState, restoreViewState } from '../src/shared/view-state.ts';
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
function open(owner = account, scope: 'wide' | 'phone' = 'wide') {
  const store = createWmStore(scope);
  const jobs: ToEngine[] = [];
  const client = createSyncClient({ post: (m) => jobs.push(m), listen() {}, close() {} });
  const sync = createRecordSync(client);
  registerWmSync(sync, store, scope);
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
    // A due write first reads: here nothing newer is on the relay.
    due: async () => {
      const req = jobs.findLast((m) => m.t === 'sync.request')!.req;
      client.receive({ t: 'sync.result', req, status: 'ok', records: [] });
      await vi.advanceTimersByTimeAsync(0);
    },
    read: async (id: string, at = 90, content: unknown = family(id)) => {
      const req = jobs.findLast((m) => m.t === 'sync.request')!.req;
      client.receive({
        t: 'sync.result',
        req,
        status: 'ok',
        records: [{ ...record(at, content), tag: 'lava89:wm:' + scope }],
      });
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
  await a.due();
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

const split = (sizes: number[]) => ({
  type: 'split',
  id: 'divider',
  dir: 'row',
  sizes,
  children: [
    { ...pane('left'), tabs: ['docs'] },
    { ...pane('right'), tabs: ['home'], active: 'home' },
  ],
});
const tree = (first: unknown) => ({
  ...family('A'),
  layouts: [first, ...family('A').layouts.slice(1)],
});
const sent = (a: ReturnType<typeof open>) => {
  const job = a.jobs.findLast((m) => m.t === 'sync.request')!;
  if (job.operation.op !== 'write') throw Error('expected write');
  return { req: job.req, content: job.operation.content };
};
it('restores the committed divider after ACK even if both cache writes failed', async () => {
  const a = open();
  const stale = split([0.5, 0.5]);
  const local = split([0.7, 0.3]);
  await a.read('A', 90, tree(stale));
  const set = kv.set;
  vi.spyOn(kv, 'set').mockImplementation((key, value) => {
    if (key !== main && !key.startsWith('wm:cache:')) set(key, value);
  });
  expect(a.store.save(main, local)).toBe(true);
  expect(kv.get(main)).toEqual(stale);
  expect(kv.get('wm:cache:' + account + ':' + main)).toEqual(stale);
  await vi.advanceTimersByTimeAsync(60_000);
  await a.due();
  const { req, content } = sent(a);
  const ack = record(165, content);
  a.client.receive({ t: 'sync.proposed', req, at: ack.at, id: ack.id });
  await vi.advanceTimersByTimeAsync(0);
  expect(a.jobs.at(-1)).toEqual({ t: 'sync.persisted', req, id: ack.id, saved: true });
  a.client.receive({ t: 'sync.result', req, status: 'ok', records: [ack] });
  await vi.advanceTimersByTimeAsync(0);
  expect(load(account, tag).pending).toBeUndefined();
  expect(load(account, tag).id).toBe(ack.id);
  a.close();
  vi.restoreAllMocks();
  const b = open();
  expect(b.store.get(main)).toEqual(local);
  await b.read('B', 170, tree(split([0.2, 0.8])));
  expect(b.store.get(main)).toEqual(local);
  expect(load(account, tag).pending).toBeUndefined();
  b.store.save(second, pane('unrelated'));
  expect(JSON.parse(load(account, tag).pending!).layouts[0]).toEqual(local);
});

const apps = (target?: unknown) => ({
  ...tree({ ...pane('same'), tabs: ['napplet'], active: 'napplet' }),
  ...(target ? { napplets: [{ napplet: target }, ...Array(8).fill(null)] } : {}),
});
it('keeps same-ID napplet targets with their owner and viewport in storage and outgoing records', async () => {
  const x = { id: 'clock' };
  const y = { ref: 'naddr1qqqqqqqq' };
  const a = open();
  await a.read('A', 90, apps(x));
  const b = open(other);
  await b.read('B', 90, apps(y));
  const c = open(account, 'phone');
  await c.read('C', 90, apps());
  fire('view:main1:napplet');
  for (const p of [a, b, c]) p.store.save(second, pane('unrelated'));
  await vi.advanceTimersByTimeAsync(60_000);
  for (const p of [a, b, c]) await p.due();
  for (const [p, owner, scope, expected] of [
    [a, account, tag, x],
    [b, other, tag, y],
    [c, account, 'lava89:wm:phone', undefined],
  ] as const) {
    const expectedRecord = apps(expected);
    const pending = JSON.parse(load(owner, scope).pending!);
    expect(pending.napplets).toEqual(expectedRecord.napplets);
    expect(sent(p).content).toEqual(pending);
  }
});

it('keeps a new local target inside its binding and ignores stale view state after switching owners', async () => {
  const name = 'main1:napplet';
  const a = open();
  await a.read('A');
  expect(restoreViewState(name, { id: 'clock', scroll: { self: 3 } })).toBe(true);
  a.store.save(main, apps().layouts[0]);
  expect(JSON.parse(load(account, tag).pending!).napplets[0]).toEqual({ napplet: { id: 'clock' } });
  expect(kv.get('view:' + name)).toEqual({ scroll: { self: 3 } });
  a.sync.suspend(other);
  a.sync.session(other, true);
  kv.set('view:' + name, { ref: 'nevent1qqqqqqqq', scroll: { self: 3 } });
  await a.read('B', 100, apps());
  expect(loadViewState(name)).toEqual({ scroll: { self: 3 } });
  a.store.save(second, pane('edit'));
  expect(JSON.parse(load(other, tag).pending!).napplets).toBeUndefined();
  a.sync.session(account, true);
  expect(loadViewState(name)).toMatchObject({ id: 'clock', scroll: { self: 3 } });
});
