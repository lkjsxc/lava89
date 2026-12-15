// A device last used before napplet targets were bound to an account and viewport kept them only in view storage.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSyncClient } from '../src/engine/client-sync.ts';
import type { ToEngine } from '../src/engine/protocol.ts';
import { createRecordSync } from '../src/engine/record-sync.ts';
import { load } from '../src/engine/record-sync-meta.ts';
import { kv } from '../src/shared/storage.ts';
import { loadViewState } from '../src/shared/view-state.ts';
import { createWmStore } from '../src/wm/store.ts';
import { registerWmSync } from '../src/wm/sync.ts';
import { account, record, tag } from './sync-page.ts';

const other = 'b'.repeat(64);
const name = 'main1:napplet';
const timer =
  'naddr1qqzhg6tdv4eqyg9zcefegjsaql4mzc0kjrq5v0ekqha798e4fdczf2faqmvx03dmsspsgqqq3yusq82u68';
const pane = (id: string, tabs = ['docs', 'home']) => ({ type: 'pane', id, tabs, active: tabs[0] });
const layouts = [pane('same', ['napplet']), pane('two'), ...Array(7).fill(null)];
const close: (() => void)[] = [];

function open() {
  const store = createWmStore('wide');
  const jobs: ToEngine[] = [];
  const client = createSyncClient({ post: (m) => jobs.push(m), listen() {}, close() {} });
  const sync = createRecordSync(client);
  registerWmSync(sync, store, 'wide');
  sync.session(account, true);
  close.push(() => {
    sync.dispose();
    store.dispose();
  });
  const read = async (at: number) => {
    const req = jobs.findLast((m) => m.t === 'sync.request')!.req;
    const content = { version: 1, presentation: 'local', layouts };
    client.receive({
      t: 'sync.result',
      req,
      status: 'ok',
      records: [{ ...record(at, content), tag }],
    });
    await vi.advanceTimersByTimeAsync(0);
  };
  return { store, sync, read };
}
beforeEach(() => {
  vi.useFakeTimers({ now: 100_000 });
});
afterEach(() => {
  for (const fn of close.splice(0)) fn();
  vi.useRealTimers();
  localStorage.clear();
});

it.each([
  [{ id: 'clock', ref: 'naddr1qqqqqqqq', title: 'Clock' }, { id: 'clock' }],
  [{ ref: timer, title: 'Timer' }, { id: 'clock' }],
  [{ ref: 'nevent1qqqqqqqq', title: 'Probe' }, { ref: 'nevent1qqqqqqqq' }],
])('adopts the view-storage target %o into the first binding only', async (saved, target) => {
  const local = { ...saved, scroll: { self: 2 } };
  kv.set(`view:${name}`, local);
  const a = open();
  await a.read(90);
  expect(loadViewState(name)).toMatchObject({
    ...target,
    layoutTarget: target,
    scroll: { self: 2 },
  });
  a.store.save('layout:main:2', pane('edit'));
  expect(JSON.parse(load(account, tag).pending!).napplets[0]).toEqual({ napplet: target });
  // A later account on this device starts from its own record, not from stale view storage.
  a.sync.suspend(other);
  kv.set(`view:${name}`, local);
  a.sync.session(other, true);
  await a.read(100);
  expect(loadViewState(name)).toEqual({ title: saved.title, scroll: { self: 2 } });
});
