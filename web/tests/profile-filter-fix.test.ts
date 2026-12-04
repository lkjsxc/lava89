import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SubHandlers } from '../src/engine/client.ts';
import type { SubState, Timeline } from '../src/engine/protocol.ts';
import { createFeedGeneration } from '../src/views/feed-generation.ts';
import { PROFILE_KINDS } from '../src/views/profile-kinds.ts';
import { newer, older, pins, pinsFeed } from './profile-pins-fixture.ts';
import { account, PUBKEY, tick, vaultEnv } from './vault-ui-fixture.ts';

const cleanup: (() => void)[] = [];
const state = (phase: SubState['phase']): SubState => ({
  phase,
  relaysAsked: 2,
  relaysAnswered: phase === 'cache' ? 0 : 2,
});
const timeline: Timeline = {
  newest: 20_000,
  oldest: 10_000,
  months: [],
  positions: [],
  supported: true,
  older: false,
};
beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => setTimeout(fn, 16));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
});
afterEach(() => {
  for (const dispose of cleanup.splice(0).reverse()) dispose();
  document.body.replaceChildren();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function fixture() {
  const f = pinsFeed(cleanup);
  f.rows('pins', pins);
  const list = f.el.querySelector<HTMLElement>('.list')!;
  const header = list.querySelector<HTMLElement>(':scope > .profile')!;
  const bar = header.querySelector<HTMLElement>('.pkinds')!;
  const slot = header.querySelector<HTMLElement>('.ppins')!;
  const buttons = [...bar.querySelectorAll<HTMLButtonElement>('.pkind')];
  const status = f.el.querySelector<HTMLElement>(':scope > .fstate')!;
  const observer = new MutationObserver(() => {});
  observer.observe(f.el, { childList: true, subtree: true });
  cleanup.push(() => observer.disconnect());
  const select = (kind: (typeof PROFILE_KINDS)[number]) => {
    buttons[PROFILE_KINDS.indexOf(kind)]!.click();
    expect(f.sent.findLast((m) => m.t === 'open' && m.query.source === 'profile')).toMatchObject({
      query: { show: kind },
    });
    expect(bar.querySelector('[aria-selected="true"]')).toBe(buttons[PROFILE_KINDS.indexOf(kind)]);
  };
  const shell = () => {
    expect(list.firstElementChild).toBe(header);
    expect(header.querySelector('.pkinds')).toBe(bar);
    const posts = bar.querySelector('.on')?.textContent === 'Posts';
    expect(header.querySelector('.ppins')).toBe(posts ? slot : null);
    expect([...bar.children]).toEqual(buttons);
    expect(header.isConnected && bar.isConnected).toBe(true);
    expect(slot.isConnected).toBe(posts);
    const removed = observer.takeRecords().flatMap((record) => [...record.removedNodes]);
    for (const node of [header, bar, ...buttons]) expect(removed).not.toContain(node);
    expect(header.compareDocumentPosition(status) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  };
  const resultKeys = () =>
    [...list.querySelectorAll<HTMLElement>(':scope > .note')].map((el) => el.dataset.key);
  return { ...f, header, bar, slot, buttons, status, select, shell, resultKeys };
}

it('keeps the exact shell and releases pins outside posts through loading and empty results', async () => {
  const f = fixture();
  const pinSub = f.sub('pins');
  expect(f.resultKeys()).toEqual([newer.key, older.key]);
  for (const kind of [...PROFILE_KINDS.slice(1, 8), 'posts'] as const) {
    const previous = f.sub('profile');
    f.select(kind);
    expect(f.sent).toContainEqual({ t: 'close', sub: previous });
    expect(f.resultKeys()).toEqual([]);
    expect(f.status.textContent).toBe('Asking relays…');
    f.shell();
    // Completion before the first window cannot announce an empty result.
    const current = f.handlers('profile');
    current.state?.(state('done'));
    expect(f.status.textContent).toBe('Asking relays…');
    current.rows([], true, true);
    expect(f.status.textContent).toBe('Nothing here.');
    f.shell();
    // An independently serialized but equal profile row must not replace its DOM.
    current.rows([{ ...f.profile }, newer], true, true);
    expect(f.resultKeys()).toEqual([newer.key]);
    expect(f.status.textContent).toBe('');
    f.shell();
    expect(f.sent).toContainEqual({ t: 'close', sub: pinSub });
    if (kind === 'posts') {
      expect(f.sub('pins')).not.toBe(pinSub);
      f.rows('pins', pins);
      expect(f.slot.querySelector('.pinrows > [data-key]')).not.toBeNull();
    }
    await vi.advanceTimersByTimeAsync(20);
  }
});

it('rejects queued old callbacks during and after a rapid sequence of filter switches', () => {
  const f = fixture();
  const posts = f.handlers('profile');
  f.select('replies');
  const replies = f.handlers('profile');
  f.select('reactions');
  f.select('posts');
  const current = f.handlers('profile');
  const stale = (handlers: SubHandlers) => {
    handlers.rows([{ ...f.profile, followers: 999 }, older], true, true);
    handlers.patch([{ op: 'insert', before: null, rows: [older] }]);
    handlers.state?.(state('failed'));
    handlers.fresh?.(999, true);
    handlers.timeline?.(timeline);
    handlers.timeWindow?.({
      t: 'timeWindow',
      sub: 'old',
      at: 10_000,
      newer: 'cache-only',
      older: 'end',
    });
  };
  stale(replies);
  stale(posts);
  expect(f.status.textContent).toBe('Asking relays…');
  expect(f.resultKeys()).toEqual([]);
  f.shell();
  current.rows([f.profile], true, false);
  current.state?.(state('cache'));
  expect(f.status.textContent).toBe('Asking relays…');
  current.rows([f.profile, newer], true, true);
  current.state?.(state('live'));
  stale(posts);
  stale(replies);
  expect(f.resultKeys()).toEqual([newer.key]);
  expect(f.status.textContent).toBe('');
  expect(f.header.querySelector('.pstats')?.textContent).toContain('1 follower');
  f.shell();
  current.patch([{ op: 'remove', key: newer.key }]);
  expect(f.status.textContent).toBe('Nothing here.');
  current.patch([{ op: 'insert', before: null, rows: [older] }]);
  expect(f.resultKeys()).toEqual([older.key]);
  f.shell();
  f.close();
  expect(() => stale(current)).not.toThrow();
});

it('preserves the shell across visibility changes but fully resets it for a new account', async () => {
  const f = fixture();
  const old = f.handlers('profile');
  f.visible.set(false);
  f.select('media');
  const hidden = f.sub('profile');
  await tick();
  expect(f.sent.findLast((m) => m.t === 'hint')).toMatchObject({ hint: { visibleSubs: [] } });
  f.handlers('profile').rows([f.profile, newer], true, true);
  f.visible.set(true);
  await tick();
  expect(f.sent.findLast((m) => m.t === 'hint')).toMatchObject({
    hint: { visibleSubs: [hidden] },
  });
  f.shell();
  const other = account({ author: { ...account().author, pubkey: 'c'.repeat(64) } });
  f.receive({ t: 'accounts', accounts: [account(), other], active: other.author.pubkey });
  expect(f.header.isConnected).toBe(false);
  expect(f.status.textContent).toBe('Asking relays…');
  old.rows([f.profile, older], true, true);
  expect(f.resultKeys()).toEqual([]);
  expect(f.sent.findLast((m) => m.t === 'open' && m.query.source === 'profile')).toMatchObject({
    query: { account: other.author.pubkey, pubkey: PUBKEY, show: 'media' },
  });
  f.rows('profile', [{ ...f.profile, self: false }]);
  expect(f.el.querySelector('.list > .profile')).not.toBe(f.header);
  expect(f.el.querySelector('.pkind.on')?.textContent).toBe('Media');
});

it('fences every callback kind, including callbacks delivered directly by a closed engine', () => {
  const f = vaultEnv();
  cleanup.push(f.dispose);
  const generation = createFeedGeneration(f.env.engine);
  const handlers = () => ({
    rows: vi.fn(),
    patch: vi.fn(),
    state: vi.fn(),
    fresh: vi.fn(),
    timeline: vi.fn(),
    timeWindow: vi.fn(),
  });
  const first = handlers();
  const second = handlers();
  const open = vi.mocked(f.env.engine.open);
  generation.next()({ source: 'profile' }, first);
  generation.next()({ source: 'profile' }, second);
  const invoke = (h: SubHandlers) => {
    h.rows([], true, true);
    h.patch([]);
    h.state?.(state('live'));
    h.fresh?.(2, false);
    h.timeline?.(timeline);
    h.timeWindow?.({ t: 'timeWindow', sub: 'test', at: 0, newer: 'cache-only', older: 'end' });
  };
  invoke(open.mock.calls[0]![1]);
  invoke(open.mock.calls[1]![1]);
  for (const fn of Object.values(first)) expect(fn).not.toHaveBeenCalled();
  for (const fn of Object.values(second)) expect(fn).toHaveBeenCalledOnce();
  generation.next();
  invoke(open.mock.calls[1]![1]);
  for (const fn of Object.values(second)) expect(fn).toHaveBeenCalledOnce();
});
