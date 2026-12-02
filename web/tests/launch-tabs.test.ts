import { afterEach, expect, it, vi } from 'vitest';
import type { SyncClient, SyncReply } from '../src/engine/client-sync.ts';
import { createRecordSync } from '../src/engine/record-sync.ts';
import { createSignal } from '../src/shared/signal.ts';
import { freshTab } from '../src/views/registry.ts';
import { launchReferenceId, matchLaunch } from '../src/wm/launch-tab.ts';
import * as L from '../src/wm/layout.ts';
import { createOpener } from '../src/wm/open-tab.ts';

afterEach(() => localStorage.clear());

it('matches refs across panes, leaves distinct refs and ordinary same-kind instances alone', () => {
  const states = { thread: { ref: 'a' }, 'thread~2': { ref: 'b' }, 'thread~3': { ref: 'a' } };
  const tabs = Object.keys(states);
  const held = (tab: string) => states[tab as keyof typeof states];
  expect(matchLaunch(tabs, 'thread', { ref: 'b' }, held)).toEqual({ tab: 'thread~2' });
  expect(matchLaunch(tabs, 'thread', { ref: 'A' }, held)).toEqual({ tab: 'thread' });
  expect(matchLaunch(tabs, 'thread', { ref: 'c' }, held)).toBeUndefined();
  expect(matchLaunch(['notifications', ...tabs], 'notifications', undefined, held)).toEqual({
    tab: 'notifications',
  });
  expect(tabs).toHaveLength(3);
});

it('reuses an adopted reference ID with missing state, without replacing a resolved napplet', async () => {
  const id = await launchReferenceId('napplet', 'nevent1example');
  expect(id).toMatch(/^napplet~launch-[0-9a-f]{64}$/);
  expect(await launchReferenceId('napplet', 'NEVENT1EXAMPLE')).toBe(id);
  expect(await launchReferenceId('napplet', 'nevent1other')).not.toBe(id);
  expect(matchLaunch([id!], 'napplet', { ref: 'nevent1example' }, () => ({}), id)).toEqual({
    tab: id,
    seed: true,
  });
  expect(
    matchLaunch([id!], 'napplet', { ref: 'nevent1example' }, () => ({ ref: 'naddr1resolved' }), id),
  ).toEqual({ tab: id });
});

it('reuses exact shared text or a blank composer, never overwriting another draft', () => {
  const tabs = ['compose', 'compose~2', 'compose~3'];
  const state = { text: 'shared fixture', shared: true } as const;
  const states = {
    compose: { text: 'unsent' },
    'compose~2': state,
    'compose~3': { media: ['file'] },
  };
  const held = (tab: string) => states[tab as keyof typeof states];
  expect(matchLaunch(tabs, 'compose', state, held)).toEqual({ tab: 'compose~2' });
  expect(matchLaunch(tabs, 'compose', { ...state, text: 'other' }, held)).toBeUndefined();
  expect(
    matchLaunch([...tabs, 'compose~4'], 'compose', state, (tab) =>
      tab === 'compose~2' ? { quote: 'note' } : (held(tab) ?? {}),
    ),
  ).toEqual({ tab: 'compose~4', seed: true });
  expect(matchLaunch(tabs, 'compose', undefined, held)).toEqual({ tab: 'compose' });
});

it('brings a matching tab in another pane forward and keeps ordinary opens independent', () => {
  let root: L.LayoutNode = L.split(
    'row',
    [L.pane(['global']), L.pane(['thread', 'home'], 'home')],
    [0.5, 0.5],
  );
  const held = new Map<string, object>([['thread', { ref: 'a' }]]);
  const show = vi.fn((tab: string) => {
    root = L.front(root, tab);
  });
  const set = vi.fn((next: L.LayoutNode) => {
    root = next;
  });
  const fresh = vi.fn(
    (kind: string, used: ReadonlySet<string>, state?: object, preferred?: string) => {
      const id = preferred ?? freshTab(kind, used);
      held.set(id, state ?? {});
      return id;
    },
  );
  const opener = createOpener({
    root: () => root,
    touched: () => L.panes(root)[0]!.id,
    touch: vi.fn(),
    set,
    show,
    own: { fresh, held: (tab) => held.get(tab) ?? {}, unmount: vi.fn(), revive: vi.fn(() => true) },
  });
  opener.launch('thread', { ref: 'a' });
  expect(show).toHaveBeenCalledWith('thread');
  expect(fresh).not.toHaveBeenCalled();
  expect(L.panes(root)[1]!.active).toBe('thread');
  opener.from('global')('thread', { ref: 'a' });
  expect(L.views(root).filter((tab) => tab.startsWith('thread'))).toEqual(['thread~2', 'thread']);
});

it('hydrates an already-front composer rather than selecting a different empty synced tab', () => {
  const root = L.pane(['compose', 'compose~2'], 'compose~2');
  const revive = vi.fn(() => true);
  const show = vi.fn();
  const fresh = vi.fn(() => 'compose~3');
  const set = vi.fn();
  const opener = createOpener({
    root: () => root,
    touched: () => root.id,
    touch: vi.fn(),
    set,
    show,
    own: { fresh, held: () => ({}), unmount: vi.fn(), revive },
  });
  const state = { text: 'shared fixture', shared: true } as const;
  opener.launch('compose', state);
  expect(revive).toHaveBeenCalledExactlyOnceWith('compose~2', state);
  expect(set).toHaveBeenCalledExactlyOnceWith(root);
  expect(show).toHaveBeenCalledExactlyOnceWith('compose~2');
  expect(fresh).not.toHaveBeenCalled();
});

it('opens only after the current read has applied, including failure and opt-out', async () => {
  let answer: (reply: SyncReply) => void = () => {};
  const client = {
    status: createSignal({}),
    request: vi.fn(
      () =>
        new Promise<SyncReply>((resolve) => {
          answer = resolve;
        }),
    ),
    session: vi.fn(),
    cancel: vi.fn(),
    onRetry: () => () => {},
  } as unknown as SyncClient;
  const sync = createRecordSync(client);
  let current: unknown = { tabs: [] };
  const apply = vi.fn((value) => {
    current = value;
    return true;
  });
  sync.register('fixture', { snapshot: () => current, apply });
  sync.session('account', true);
  const open = vi.fn(() => current);
  const launch = sync.afterRead().then(open);
  await Promise.resolve();
  expect(open).not.toHaveBeenCalled();
  const remote = { tabs: ['thread'] };
  answer({ status: 'ok', records: [{ tag: 'fixture', at: 1, id: 'event', content: remote }] });
  await expect(launch).resolves.toEqual(remote);
  expect(apply).toHaveBeenCalledOnce();
  sync.suspend();
  sync.session('account', true);
  const failed = sync.afterRead().then(open);
  answer({ status: 'offline', records: [] });
  await expect(failed).resolves.toEqual(remote);
  sync.session('account', false);
  await expect(sync.afterRead()).resolves.toBeUndefined();
  sync.dispose();
});
