import { pane, split } from 'lava89-tiles';
import { afterEach, expect, it, vi } from 'vitest';
import { createSyncClient } from '../src/engine/client-sync.ts';
import type { ToEngine } from '../src/engine/protocol.ts';
import { canonical, createRecordSync, QUIET_MS } from '../src/engine/record-sync.ts';
import { kv } from '../src/shared/storage.ts';
import { parseClosed } from '../src/wm/closed.ts';
import { otherTabs } from '../src/wm/other-tabs.ts';
import { presetOf } from '../src/wm/presets.ts';
import { createWmStore } from '../src/wm/store.ts';
import { registerWmSync } from '../src/wm/sync.ts';

const former = { type: 'pane', id: '0123abcd', tabs: ['global', 'bookmarks'], active: 'global' };
const blank = { ...former, tabs: ['new'], active: 'new' };
const account = 'a'.repeat(64);
const obsolete = (kind: string) => ({ kind, state: {}, pane: 'first', index: 0 });

afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

it('purges join instances across panes and inactive workspaces without folding real Accounts tabs', () => {
  const reading = pane(['join', 'home', 'join~3'], 'join~3');
  const accounts = pane(['account~2', 'account']);
  const old = split('row', [reading, pane(['join~2']), accounts], [0.4, 0.2, 0.4]);
  kv.set('layout:main:4', old);
  const dangling = split('row', [pane(['home'], 'join~7'), pane(['settings'])]);
  kv.set('layout:guest:3', dangling);
  kv.set('view:main4:join~3', { title: 'Create account' });
  const store = createWmStore('wide');
  expect(store.get('layout:main:4')).toEqual({
    ...old,
    children: [{ ...reading, tabs: ['home'], active: 'home' }, accounts],
    sizes: [0.5, 0.5],
  });
  expect(kv.get('layout:main:4')).toEqual(store.get('layout:main:4'));
  expect(kv.get('layout:guest:3')).toMatchObject({
    children: [{ tabs: ['home'], active: 'home' }, { tabs: ['settings'] }],
  });
  expect(otherTabs(store, 'main', 1).map((t) => t.tab)).toEqual(['home', 'account~2', 'account']);
  expect(parseClosed(['join', 'join~2', 'account'].map(obsolete)).map((t) => t.kind)).toEqual([
    'account',
  ]);
  store.dispose();
});

it.each(['phone', 'wide'] as const)(
  'sets fresh and untouched workspace 2 to New tab (%s)',
  (scope) => {
    for (const space of [2, 3, 9])
      for (const family of ['guest', 'main'])
        expect(presetOf(space, scope === 'phone' ? 390 : 1440, family)).toMatchObject({
          tabs: ['new'],
          active: 'new',
        });
    kv.set('wm:legacyLayoutScope', scope === 'wide' ? 'phone' : 'wide');
    const key = `layout:${scope}:main:2`;
    kv.set(key, former);
    kv.set('view:main2:global', { head: 'cached-note' });
    const store = createWmStore(scope);
    expect(store.space('main', 2).stored).toEqual(blank);
    expect(kv.get(key)).toEqual(blank);
    const newLayout = { ...former, id: pane([]).id };
    kv.set(key, newLayout);
    window.dispatchEvent(
      new StorageEvent('storage', { key: `lkjstr:${key}`, newValue: JSON.stringify(newLayout) }),
    );
    expect(store.space('main', 2).stored).toEqual(newLayout);
    store.dispose();
  },
);

it.each([
  { ...former, active: 'bookmarks' },
  { ...former, tabs: ['bookmarks', 'global'] },
  { ...former, tabs: ['global', 'bookmarks', 'settings'] },
  { ...former, vtabs: true },
  split('col', [pane(['global']), pane(['bookmarks'])], [0.3, 0.7]),
])('keeps a changed workspace 2 layout %#', (layout) => {
  kv.set('layout:main:2', layout);
  const store = createWmStore('wide');
  expect(store.space('main', 2).stored).toEqual(layout);
  expect(kv.get('layout:main:2')).toEqual(layout);
  store.dispose();
});

it.each([
  ['view:main2:global', { filter: { text: 'custom' } }],
  ['closed:main2', [obsolete('settings')]],
])('keeps the former-shaped workspace 2 with user state in %s', (key, data) => {
  kv.set(key, data);
  kv.set('layout:main:2', former);
  const store = createWmStore('phone');
  expect(store.space('main', 2).stored).toEqual(former);
  expect(kv.get(key)).toEqual(data);
  store.dispose();
});

const record = () => ({
  version: 1,
  layouts: [
    pane(['join~2', 'join'], 'join'),
    former,
    pane(['docs', 'join~3', 'account']),
    ...Array<null>(6).fill(null),
  ] as const,
});

function syncFixture(scope: 'phone' | 'wide', cached?: 'base' | 'pending') {
  vi.useFakeTimers();
  const tag = `lava89:wm:${scope}`;
  const legacy = record();
  const messages: Extract<ToEngine, { t: 'sync.request' }>[] = [];
  const client = createSyncClient({
    post: (m) => {
      if (m.t === 'sync.request') messages.push(m);
    },
    listen() {},
    close() {},
  });
  if (cached)
    kv.set(`sync:${account}:${tag}`, {
      [cached]: canonical(legacy),
      id: 'b'.repeat(64),
      at: 1,
    });
  const sync = createRecordSync(client);
  const store = createWmStore(scope);
  registerWmSync(sync, store, scope);
  sync.session(account, true);
  return {
    legacy,
    store,
    messages,
    answer(status: 'ok' | 'offline', content?: unknown, at = 2) {
      client.receive({
        t: 'sync.result',
        status,
        req: messages.at(-1)!.req,
        records: content ? [{ tag, id: 'c'.repeat(64), at, content }] : [],
      });
    },
    // A due write first reads: here nothing newer is on the relay.
    async due() {
      await vi.advanceTimersByTimeAsync(QUIET_MS);
      this.answer('ok');
      await vi.advanceTimersByTimeAsync(0);
    },
    retry: client.retry,
    close() {
      sync.dispose();
      store.dispose();
    },
  };
}

it.each(['phone', 'wide'] as const)(
  'republishes a clean version 1 record in the %s scope',
  async (scope) => {
    const f = syncFixture(scope);
    f.answer('ok', f.legacy);
    await f.due();
    const expected = {
      presentation: 'local',
      version: 1,
      layouts: [
        { ...f.legacy.layouts[0], tabs: ['new'], active: 'new' },
        blank,
        { ...f.legacy.layouts[2], tabs: ['docs', 'account'], active: 'docs' },
        ...Array(6).fill(null),
      ],
    };
    expect(f.messages.map((m) => m.operation.op)).toEqual(['read', 'read', 'write']);
    expect(f.messages.at(-1)?.operation).toMatchObject({ op: 'write', content: expected });
    expect(f.store.get('layout:main:3')).toEqual(expected.layouts[2]);
    f.answer('ok', expected);
    await vi.advanceTimersByTimeAsync(QUIET_MS);
    f.retry();
    // Another upgraded reader sees this record as clean, with no corrective echo.
    f.answer('ok', expected, 3);
    await vi.advanceTimersByTimeAsync(QUIET_MS);
    expect(f.messages.map((m) => m.operation.op)).toEqual(['read', 'read', 'write', 'read']);
    f.retry();
    f.answer('ok', f.legacy, 4);
    await f.due();
    expect(f.messages.at(-1)?.operation).toMatchObject({ op: 'write', content: expected });
    expect(f.messages.map((m) => m.operation.op)).toEqual([
      'read',
      'read',
      'write',
      'read',
      'read',
      'read',
      'write',
    ]);
    f.close();
  },
);

it.each(['base', 'pending'] as const)(
  'repairs a cached legacy %s only after a successful read',
  async (cached) => {
    const f = syncFixture('wide', cached);
    expect(f.store.get('layout:main:2')).toEqual(blank);
    const operations = () => f.messages.map((m) => m.operation.op);
    // A cached layout may need repair, but a failed read never authorizes a write.
    for (const [index, delay] of [5000, 15000, 60000].entries()) {
      f.answer('offline');
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(operations()).toEqual(Array(index + 1).fill('read'));
      await vi.advanceTimersByTimeAsync(1);
      expect(operations()).toEqual(Array(index + 2).fill('read'));
    }
    f.answer('offline');
    await vi.advanceTimersByTimeAsync(2 * QUIET_MS);
    expect(operations()).toEqual(['read', 'read', 'read', 'read']);
    f.retry();
    f.answer('ok');
    await f.due();
    expect(operations()).toEqual([...Array(6).fill('read'), 'write']);
    expect(JSON.stringify(f.messages.at(-1)?.operation)).not.toContain('join');
    f.close();
  },
);

it('adopts newer records and protects customized workspace 2 in a legacy record', async () => {
  const f = syncFixture('wide', 'base');
  const custom = { ...former, active: 'bookmarks' };
  const newer = { version: 1, layouts: [pane(['home']), custom, ...Array(7).fill(null)] };
  f.answer('ok', newer);
  await vi.advanceTimersByTimeAsync(QUIET_MS);
  expect(f.store.get('layout:main:2')).toEqual(former);
  const reload = createWmStore('wide');
  expect(reload.get('layout:main:2')).toEqual(former);
  reload.dispose();
  expect(f.messages.map((m) => m.operation.op)).toEqual(['read']);
  f.close();
});

it('repairs obsolete synced tabs while preserving workspace 2 with a saved filter', async () => {
  kv.set('view:main2:bookmarks', { filter: { text: 'read later' } });
  const f = syncFixture('wide');
  f.answer('ok', f.legacy);
  await f.due();
  expect(f.store.get('layout:main:2')).toEqual(former);
  expect(f.messages.at(-1)?.operation).toMatchObject({
    op: 'write',
    content: {
      layouts: [
        expect.objectContaining({ tabs: ['new'] }),
        former,
        expect.anything(),
        ...Array(6).fill(null),
      ],
    },
  });
  f.close();
});
