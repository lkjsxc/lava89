import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSyncClient } from '../src/engine/client-sync.ts';
import type { SyncRecord, ToEngine } from '../src/engine/protocol.ts';
import { canonical, createRecordSync } from '../src/engine/record-sync.ts';
import { layoutKey } from '../src/shared/layout-store.ts';
import { kv } from '../src/shared/storage.ts';
import { freshTab } from '../src/views/registry.ts';
import { createClosed } from '../src/wm/closed.ts';
import { createDuplicateCleanup } from '../src/wm/duplicate-cleanup.ts';
import * as L from '../src/wm/layout.ts';
import { inspectLayout, parseLayout } from '../src/wm/layout-parse.ts';
import { sharedLayout } from '../src/wm/layout-presentation.ts';
import type { LayoutScope } from '../src/wm/layout-scope.ts';
import { createOpener } from '../src/wm/open-tab.ts';
import { createWmStore } from '../src/wm/store.ts';
import { registerWmSync } from '../src/wm/sync.ts';

const owner = 'a'.repeat(64);
const main = layoutKey('main');
const second = layoutKey('main', 2);
const tag = 'lava89:wm:wide';
const pane = (id: string, tabs: string[], active = tabs[0]!) =>
  ({ type: 'pane', id, tabs, active }) as const;
const clean = {
  type: 'split',
  id: 'root',
  dir: 'row',
  sizes: [0.6, 0.4],
  children: [pane('left', ['home', 'home~2', 'compose']), pane('right', ['bookmarks', 'account'])],
} as const;
const broken = {
  ...clean,
  children: [
    pane('left', ['home', 'home', 'home~2', 'compose']),
    pane('right', ['bookmarks', 'account', 'home'], 'home'),
  ],
};
const other = pane('other', ['home', 'home~2']);
const record = (layout: unknown, more: unknown = other) => ({
  version: 1,
  layouts: [layout, more, ...Array(7).fill(null)],
});
const structure = (layout: L.LayoutNode) => ({
  ...record(sharedLayout(layout)),
  presentation: 'local',
});
const event = (content: unknown, at = 1, scope: LayoutScope = 'wide'): SyncRecord => ({
  tag: `lava89:wm:${scope}`,
  content,
  at,
  id: String(at).padStart(64, '0'),
});
const disposers: (() => void)[] = [];
function fixture(scope: LayoutScope = 'wide') {
  const requests: ToEngine[] = [];
  const client = createSyncClient({
    post: (message) => requests.push(message),
    listen() {},
    close() {},
  });
  const coordinator = createRecordSync(client);
  const store = createWmStore(scope);
  registerWmSync(coordinator, store, scope);
  const jobs = () => requests.filter((message) => message.t === 'sync.request');
  const writes = () => jobs().filter((message) => message.operation.op === 'write');
  const reply = (status: string, records: SyncRecord[] = []) =>
    client.receive({ t: 'sync.result', req: jobs().at(-1)!.req, status, records });
  disposers.push(() => {
    coordinator.dispose();
    store.dispose();
  });
  return { store, coordinator, client, jobs, writes, reply };
}
beforeEach(() => vi.useFakeTimers({ now: 100_000 }));
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
});
const turn = () => vi.advanceTimersByTimeAsync(0);
const quiet = () => vi.advanceTimersByTimeAsync(60_100);
it('normalizes the same instance id once, keeps distinct ids and stable sizes', () => {
  const result = inspectLayout(broken);
  expect(result?.duplicateIds).toBe(true);
  expect(result?.layout).toEqual(clean);
  expect(inspectLayout(result?.layout)).toEqual({ layout: clean, duplicateIds: false });
  const fractional = {
    ...clean,
    children: [...clean.children, other],
    sizes: [0.2925779635963053, 0.5506906164787196, 0.15673141992497497],
  };
  const root = { ...fractional, children: [...clean.children, pane('third', ['docs'])] };
  expect(parseLayout(root)).toEqual(root);
  expect(parseLayout(parseLayout(root))).toEqual(root);
});
it('adopts a matching pending snapshot without a layout write or publication', async () => {
  const f = fixture();
  f.store.apply(main, pane('before', ['home']));
  f.store.apply(second, other);
  f.coordinator.session(owner, true);
  f.reply('ok');
  await turn();
  f.store.save(main, clean);
  await vi.advanceTimersByTimeAsync(500);
  const save = vi.spyOn(kv, 'set');
  const watch = vi.fn();
  f.store.space('main', 1).watch(watch);
  f.client.retry();
  f.reply('ok', [event(record(clean))]);
  await turn();
  await quiet();
  expect(f.writes()).toHaveLength(0);
  expect(watch).not.toHaveBeenCalled();
  expect(save.mock.calls.filter(([key]) => key.startsWith('layout:'))).toHaveLength(0);
  expect(kv.get(`sync:${owner}:${tag}`)).toMatchObject({
    base: canonical(structure(clean)),
    id: event(record(clean)).id,
  });
});
it('repairs repeated ids within and across panes and workspaces once; never crosses phone/wide', async () => {
  const f = fixture();
  const phone = createWmStore('phone');
  disposers.push(() => phone.dispose());
  phone.apply(main, pane('phone', ['home~news', 'compose']));
  const phoneBefore = kv.get('layout:phone:main');
  const savedState = { text: 'keep the draft', reader: { id: 'keep' } };
  kv.set('view:main1:compose', savedState);
  const damagedOther = pane('other', ['home', 'home', 'home~2']);
  const damaged = record(broken, damagedOther);
  f.coordinator.session(owner, true);
  f.reply('ok', [event(damaged)]);
  await turn();
  expect(f.store.get(main)).toEqual(sharedLayout(clean));
  expect(f.store.get(second)).toEqual(other);
  expect(kv.get('layout:phone:main')).toEqual(phoneBefore);
  expect(kv.get('view:main1:compose')).toEqual(savedState);
  expect(f.writes()).toHaveLength(0);
  await quiet();
  expect(f.writes()).toHaveLength(1);
  expect(f.writes()[0]?.operation).toEqual({
    op: 'write',
    tag,
    content: structure(clean),
    after: { at: 1, id: event(broken).id },
    intentAt: 100,
  });
  f.reply('ok', [event(structure(clean), 100)]);
  await turn();
  f.coordinator.suspend();
  f.coordinator.session('', false);
  f.coordinator.session(owner, true);
  expect(f.jobs().at(-1)?.operation).toEqual({
    op: 'read',
    tags: [tag],
    known: { [tag]: event(structure(clean), 100).id },
  });
  f.reply('ok');
  await turn();
  await quiet();
  expect(f.writes()).toHaveLength(1);
  expect(f.store.get(main)).toEqual(sharedLayout(clean));
  expect(f.store.get(second)).toEqual(other);
});
it('does not publish a repair from stale cache before a successful read; newer clean remote wins', async () => {
  const f = fixture();
  kv.set(`sync:${owner}:${tag}`, {
    base: canonical(record(broken)),
    at: 1,
    id: event(record(broken)).id,
    attempt: -60_000,
  });
  f.coordinator.session(owner, true);
  expect(f.store.get(main)).toEqual(sharedLayout(clean));
  f.reply('offline');
  await turn();
  await quiet();
  expect(f.writes()).toHaveLength(0);
  const next = pane('newer', ['docs', 'home', 'home~2']);
  f.client.retry();
  f.reply('ok', [event(record(next), 2)]);
  await turn();
  await quiet();
  expect(f.store.get(main)).toEqual(next);
  expect(f.writes()).toHaveLength(0);
});
it('manual cleanup archives only explicitly chosen distinct ids and refuses a stale or entire-kind selection', () => {
  let root: L.LayoutNode = pane('left', ['compose', 'compose~2', 'home']);
  const closed = createClosed('main1');
  const state = { text: 'different draft', tabCompanions: { ':outbox': { text: 'pending' } } };
  const drop = vi.fn();
  const cleanup = createDuplicateCleanup(
    {
      root: () => root,
      set: (next) => {
        root = next;
      },
      own: {
        unmount: vi.fn(),
        held: (id) => (id === 'compose~2' ? state : {}),
        drop,
        revive: () => true,
      },
      closed,
      live: () => true,
    },
    () => 'Post',
  );
  expect(cleanup.duplicateCandidates()).toEqual([
    {
      kind: 'compose',
      tabs: [
        { id: 'compose', title: 'Post' },
        { id: 'compose~2', title: 'Post' },
      ],
    },
  ]);
  expect(cleanup.cleanupDuplicates(['compose', 'compose~2'])).toBe(false);
  expect(cleanup.cleanupDuplicates(['home'])).toBe(false);
  const refuse = vi.spyOn(kv, 'durably').mockReturnValue(false);
  expect(cleanup.cleanupDuplicates(['compose~2'])).toBe(false);
  expect(L.views(root)).toEqual(['compose', 'compose~2', 'home']);
  expect(drop).not.toHaveBeenCalled();
  refuse.mockRestore();
  expect(cleanup.cleanupDuplicates(['compose~2'])).toBe(true);
  expect(L.views(root)).toEqual(['compose', 'home']);
  expect(drop).toHaveBeenCalledExactlyOnceWith('compose~2');
  expect(closed.pop()).toMatchObject({ kind: 'compose', state });
  expect(cleanup.cleanupDuplicates(['compose~2'])).toBe(false);
});
it('repairs exact instance IDs before a new launch and publishes the resulting layout once', async () => {
  const f = fixture();
  const id = `thread~launch-${'a'.repeat(64)}`;
  const different = `thread~launch-${'b'.repeat(64)}`;
  const expected = {
    ...sharedLayout(clean),
    children: [pane('left', [id, 'thread~2', different]), pane('right', ['home'])],
  };
  const damaged = {
    ...expected,
    children: [pane('left', [id, id, 'thread~2', different]), pane('right', ['home', id], id)],
  };
  const root = () => f.store.get(main) as L.LayoutNode;
  const held = new Map<string, object>([['thread~2', { ref: 'nevent1legacy' }]]);
  const fresh = (kind: string, used: ReadonlySet<string>, state?: object) => {
    const tab = freshTab(kind, used);
    held.set(tab, state ?? {});
    return tab;
  };
  const save = (next: L.LayoutNode) => f.store.save(main, next);
  const opener = createOpener({
    root,
    touched: () => L.panes(root())[0]!.id,
    touch: vi.fn(),
    set: save,
    show: (tab) => save(L.front(root(), tab)),
    own: {
      fresh,
      held: (tab) => held.get(tab) ?? {},
      unmount: vi.fn(),
      revive: (tab, state) => {
        held.set(tab, state ?? {});
        return true;
      },
    },
  });
  f.coordinator.session(owner, true);
  const launch = f.coordinator.afterRead().then(() => {
    expect(root()).toEqual(expected);
    expect(kv.get(`sync:${owner}:${tag}`)).toMatchObject({
      pending: canonical(structure(expected)),
    });
    opener.launch('thread', { ref: 'nevent1example' });
  });
  f.reply('ok', [event(record(damaged))]);
  await launch;
  const opened = {
    ...expected,
    children: [
      pane('left', [id, 'thread~2', different, 'thread'], 'thread'),
      pane('right', ['home']),
    ],
  };
  expect([root(), held.get('thread')]).toEqual([opened, { ref: 'nevent1example' }]);
  await quiet();
  expect(f.writes()).toHaveLength(1);
  expect(f.writes()[0]?.operation).toEqual({
    op: 'write',
    tag,
    content: structure(opened),
    after: { at: 1, id: event(broken).id },
    intentAt: 100,
  });
  f.reply('ok', [event(structure(opened), 100)]);
  await turn();
  await quiet();
  expect(f.writes()).toHaveLength(1);
});
