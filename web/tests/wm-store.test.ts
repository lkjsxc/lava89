import { pane, split } from 'lava89-tiles';
import { afterEach, expect, it, vi } from 'vitest';
import { kv } from '../src/shared/storage.ts';
import { createWmStore } from '../src/wm/store.ts';

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

it('applies a competing layout save only within the workspace that wrote it', () => {
  vi.useFakeTimers();
  const store = createWmStore();
  const first = store.space('main', 1);
  const observed = vi.fn();
  first.watch(observed);
  const search = pane(['global', 'search'], 'search');
  const global = pane(['global']);
  const foreignSave = (key: string): void => {
    const newValue = JSON.stringify(global);
    localStorage.setItem(key, newValue);
    window.dispatchEvent(new StorageEvent('storage', { key, newValue }));
  };
  try {
    first.save(search);
    foreignSave('lkjstr:layout:main');
    vi.advanceTimersByTime(500);
    expect(observed).toHaveBeenCalledExactlyOnceWith(global);
    expect(store.get('layout:main')).toEqual(global);
    expect(localStorage.getItem('lkjstr:layout:main')).toBe(JSON.stringify(global));

    observed.mockClear();
    first.save(search);
    foreignSave('lkjstr:layout:main:2');
    vi.advanceTimersByTime(500);
    expect(observed).not.toHaveBeenCalled();
    expect(localStorage.getItem('lkjstr:layout:main')).toBe(JSON.stringify(search));
    expect(store.get('layout:main:2')).toEqual(global);
  } finally {
    store.dispose();
  }
});

it('keeps a committed layout when a queued notification still carries an older tree', () => {
  vi.useFakeTimers();
  const key = 'lkjstr:layout:main';
  const left = pane(['global', 'search']);
  const right = pane(['docs']);
  const start = split('row', [left, right], [0.4, 0.6]);
  const older = { ...start, sizes: [0.62, 0.38] };
  const latest = {
    ...start,
    sizes: [0.55, 0.45],
    children: [
      { ...left, tabs: ['global'] },
      { ...right, tabs: ['search', 'docs'] },
    ],
  };
  localStorage.setItem(key, JSON.stringify(start));
  const a = createWmStore();
  const b = createWmStore();
  const observe = vi.fn();
  const notify = (value: unknown) =>
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: JSON.stringify(value) }));
  a.space('main', 1).watch(observe);
  try {
    b.save('layout:main', older);
    vi.advanceTimersByTime(500);
    a.save('layout:main', latest);
    notify(older);
    expect(observe).not.toHaveBeenCalled();
    expect(a.get('layout:main')).toEqual(latest);
    expect(b.get('layout:main')).toEqual(latest);
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual(latest);
  } finally {
    a.dispose();
    b.dispose();
  }
});

it('waits for a divider before adopting the latest sibling-tab layout', async () => {
  vi.useFakeTimers();
  const key = 'lkjstr:layout:main';
  const layout = split('row', [pane(['global']), pane(['docs'])], [0.4, 0.6]);
  const newerPane = { ...layout.children[1]!, tabs: ['docs', 'search'] };
  const newest = { ...layout, children: [layout.children[0]!, newerPane] };
  localStorage.setItem(key, JSON.stringify(layout));
  const store = createWmStore();
  const space = store.space('main', 1);
  const observe = vi.fn();
  const notify = vi.fn();
  space.watch(observe);
  store.watchChanges(notify);
  const release = store.gesture.begin('resize', vi.fn());
  expect(release).toBeDefined();
  try {
    for (const foreign of [{ ...layout, sizes: [0.6, 0.4] }, newest]) {
      const newValue = JSON.stringify(foreign);
      localStorage.setItem(key, newValue);
      window.dispatchEvent(new StorageEvent('storage', { key, newValue }));
    }
    expect(observe).not.toHaveBeenCalled();
    expect(store.get('layout:main')).toEqual(layout);
    space.save({ ...layout, sizes: [0.55, 0.45] });
    release?.();
    await Promise.resolve();
    const expected = { ...newest, sizes: [0.55, 0.45] };
    expect(observe).toHaveBeenCalledExactlyOnceWith(expected);
    expect(store.get('layout:main')).toEqual(expected);
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual(expected);
    expect(notify).toHaveBeenCalledExactlyOnceWith('layout:main', 'edit');
  } finally {
    release?.();
    store.dispose();
  }
});

it('restores an account cache on switch while this page keeps its tab selection', () => {
  const left = { ...pane(['account', 'login'], 'login'), id: 'left' };
  const right = { ...pane(['docs']), id: 'right' };
  const cachedA = { ...split('row', [left, right], [0.3, 0.7]), id: 'root' };
  const store = createWmStore();
  try {
    store.bindOwner('a');
    store.save('layout:main', cachedA);
    store.bindOwner('b');
    const shown = {
      ...cachedA,
      sizes: [0.5, 0.5],
      children: [{ ...left, active: 'account' }, right],
    };
    store.save('layout:main', shown);
    store.bindOwner('a');
    // Structure and weights are A's; the Accounts tab pressed on this page stays in front.
    expect(store.get('layout:main')).toEqual({
      ...cachedA,
      children: [{ ...left, active: 'account' }, right],
    });
  } finally {
    store.dispose();
  }
});

it('shares a same-account sibling page selection without its structure', () => {
  const left = { ...pane(['global', 'docs'], 'docs'), id: 'left' };
  const right = { ...pane(['search']), id: 'right' };
  const start = { ...split('row', [left, right], [0.5, 0.5]), id: 'root' };
  const cacheKey = 'wm:cache:a:layout:main';
  const notify = () => {
    const key = `lkjstr:${cacheKey}`;
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: localStorage.getItem(key) }));
  };
  const a = createWmStore();
  const b = createWmStore();
  try {
    a.bindOwner('a');
    b.bindOwner('a');
    a.save('layout:main', start);
    b.apply('layout:main', start);
    // The sibling opens a tab: its structure waits for the journal, its selection then comes with it.
    const opened = {
      ...start,
      children: [{ ...left, tabs: ['global', 'docs', 'new'], active: 'new' }, right],
    };
    b.save('layout:main', opened);
    notify();
    expect(a.get('layout:main')).toEqual(start);
    const journal = {
      ...opened,
      children: [{ ...opened.children[0]!, active: 'docs' }, right],
    };
    a.apply('layout:main', journal, true);
    expect(a.get('layout:main')).toEqual(opened);
    expect(JSON.parse(localStorage.getItem(`lkjstr:${cacheKey}`)!)).toEqual(opened);
    // A selection alone follows through the account cache.
    const picked = {
      ...opened,
      children: [{ ...opened.children[0]!, active: 'global' }, right],
    };
    b.save('layout:main', picked);
    notify();
    expect(a.get('layout:main')).toEqual(picked);
    // The sibling's own journal apply keeps this page's newer cache selection.
    a.apply('layout:main', journal, true);
    expect(a.get('layout:main')).toEqual(picked);
  } finally {
    a.dispose();
    b.dispose();
  }
});

it.each(['quota', 'blocked'])(
  'restores session layout keys after %s storage failures',
  (failure) => {
    const store = createWmStore();
    const layout = pane(['search']);
    const own = 'wm:cache:a:layout:main';
    const other = 'wm:cache:b:layout:main';
    const backend = localStorage;
    kv.set(other, pane(['docs']));
    kv.set('existing', 'saved');
    try {
      vi.stubGlobal(
        'localStorage',
        failure === 'blocked'
          ? undefined
          : {
              getItem: backend.getItem.bind(backend),
              key: backend.key.bind(backend),
              length: backend.length,
              setItem() {
                throw new DOMException('full', 'QuotaExceededError');
              },
            },
      );
      kv.set(own, layout);
      kv.set('existing', 'session');
      if (failure === 'blocked') vi.unstubAllGlobals();
      expect(kv.get(own)).toEqual(layout);
      expect(kv.get('existing')).toBe('session');
      store.bindOwner('a');
      expect(store.get('layout:main')).toEqual(layout);
      expect(kv.keys('wm:cache:a:')).toEqual([own]);
      expect(kv.keys().sort()).toEqual(['existing', own, other]);
      expect(backend.getItem('lkjstr:existing')).toBe('"saved"');
      vi.unstubAllGlobals();
      kv.remove(own);
      expect(kv.keys('wm:cache:a:')).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
      store.dispose();
      kv.remove(own);
      kv.remove('existing');
    }
  },
);
