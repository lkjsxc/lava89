import { afterEach, expect, it, vi } from 'vitest';
import { pane, split } from '../src/wm/layout.ts';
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
  store.watchLocal(notify);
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
    expect(notify).toHaveBeenCalledTimes(2);
  } finally {
    release?.();
    store.dispose();
  }
});
