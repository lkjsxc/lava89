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
  const read = async (at?: number, extra = {}) => {
    const req = jobs.findLast((m) => m.t === 'sync.request')!.req;
    const content = { version: 1, presentation: 'local', layouts, ...extra };
    client.receive({
      t: 'sync.result',
      req,
      status: 'ok',
      records: at === undefined ? [] : [{ ...record(at, content), tag }],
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

it('keeps the tab target for a later account that has no layout of its own', async () => {
  kv.set(`view:${name}`, { id: 'clock', ref: 'naddr1qqqqqqqq', title: 'Clock' });
  const a = open();
  await a.read(90);
  a.sync.suspend(other);
  a.sync.session(other, true);
  // No record and no cached layout: the tree on screen stays, and so does what its tab shows.
  await a.read();
  expect(a.store.get('layout:main')).toMatchObject(pane('same', ['napplet']));
  expect(loadViewState(name)).toMatchObject({ id: 'clock', layoutTarget: { id: 'clock' } });
});

it('keeps known targets when a newer record carries none, and clears one an array omits', async () => {
  const a = open();
  await a.read(90, { napplets: [{ napplet: { id: 'clock' } }, ...Array(8).fill(null)] });
  expect(loadViewState(name)).toMatchObject({ id: 'clock' });
  // An older client rewrote the layout without the napplets field.
  a.sync.suspend(account);
  a.sync.session(account, true);
  await a.read(100);
  expect(loadViewState(name)).toMatchObject({ id: 'clock', layoutTarget: { id: 'clock' } });
  // A newer client's array without this tab is an explicit removal.
  a.sync.suspend(account);
  a.sync.session(account, true);
  await a.read(110, {
    layouts: [pane('same', ['napplet', 'napplet~2']), ...layouts.slice(1)],
    napplets: [{ 'napplet~2': { id: 'clock' } }, ...Array(8).fill(null)],
  });
  expect(loadViewState(name)).not.toHaveProperty('id');
});

it('never publishes the previous account’s targets as a later account’s own', async () => {
  const a = open();
  await a.read(90, { napplets: [{ napplet: { id: 'clock' } }, ...Array(8).fill(null)] });
  a.sync.suspend(other);
  a.sync.session(other, true);
  // B edits while its read is still out, then the read finds no layout record of B's.
  a.store.save('layout:main:2', pane('edit'));
  await a.read();
  a.store.save('layout:main:3', pane('later'));
  await vi.advanceTimersByTimeAsync(0);
  const pending = JSON.parse(load(other, tag).pending!);
  expect(pending.layouts[2]).toMatchObject({ id: 'later' });
  expect(pending.napplets).toBeUndefined();
  // B still shows the tab it kept; A's own record is untouched.
  expect(loadViewState(name)).toMatchObject({ id: 'clock' });
  expect(JSON.parse(load(account, tag).base!).napplets[0]).toEqual({ napplet: { id: 'clock' } });
});
