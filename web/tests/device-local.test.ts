import { afterEach, expect, it, vi } from 'vitest';
import type { createRecordSync } from '../src/engine/record-sync.ts';
import { canonical, load } from '../src/engine/record-sync-meta.ts';
import { kv } from '../src/shared/storage.ts';
import type { LayoutNode } from '../src/wm/layout.ts';
import { localPresentation, sharedLayout } from '../src/wm/layout-presentation.ts';
import { createWmStore } from '../src/wm/store.ts';
import { registerWmSync } from '../src/wm/sync.ts';

const a = {
  type: 'pane',
  id: 'read',
  tabs: ['global', 'home'],
  active: 'global',
  zoom: 'max',
} as const;
const b = { type: 'pane', id: 'other', tabs: ['settings', 'docs'], active: 'settings' } as const;
const local: LayoutNode = {
  type: 'split',
  id: 'root',
  dir: 'row',
  children: [a, b],
  sizes: [0.7, 0.3],
};
const remote: LayoutNode = {
  ...local,
  children: [
    { ...a, tabs: ['home', 'global'], active: 'home', zoom: undefined },
    { ...b, active: 'docs', zoom: 'max', vtabs: true },
  ],
  sizes: [0.2, 0.8],
};
const record = (tree: LayoutNode) => ({ version: 1, layouts: [tree, ...Array(8).fill(null)] });
const structure = (tree: LayoutNode) => ({ ...record(sharedLayout(tree)), presentation: 'local' });
let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  localStorage.clear();
});

it('carries starter ratios and preserves existing device ratios', () => {
  expect(sharedLayout(local)).toEqual({
    ...local,
    sizes: local.sizes,
    children: [{ type: 'pane', id: 'read', tabs: ['global', 'home'], active: 'global' }, b],
  });
  const adopted = localPresentation(remote, local);
  expect(adopted).toEqual({
    ...remote,
    sizes: local.sizes,
    children: [
      { ...a, tabs: ['home', 'global'] },
      { ...b, vtabs: true },
    ],
  });
  expect(localPresentation(remote, null)).toEqual(sharedLayout(remote));
  expect(sharedLayout(adopted)).toEqual({ ...sharedLayout(remote), sizes: local.sizes });
});

it('leaves local storage and watchers alone for legacy presentation-only records', () => {
  const register = vi
    .fn<ReturnType<typeof createRecordSync>['register']>()
    .mockReturnValue(vi.fn());
  const store = createWmStore('wide');
  dispose = store.dispose;
  store.apply('layout:main', local);
  registerWmSync({ register }, store, 'wide');
  const binding = register.mock.calls[0]![1];
  const watch = vi.fn();
  store.space('main', 1).watch(watch);
  const incoming: LayoutNode = {
    ...local,
    children: [
      { ...a, active: 'home', zoom: undefined },
      { ...b, active: 'docs', zoom: 'max' },
    ],
  };
  expect(binding.apply(record(incoming))).toBe(true);
  expect(store.get('layout:main')).toEqual(local);
  expect(watch).not.toHaveBeenCalled();
  expect(binding.apply(record({ ...incoming, sizes: [0.1, 0.9] }))).toBe(true);
  expect(store.get('layout:main')).toEqual(local);
  expect(watch).not.toHaveBeenCalled();
  expect(binding.snapshot()).toEqual(structure(local));
  kv.set('sync:reader:lava89:wm:wide', {
    base: canonical(record(local)),
    pending: canonical(record(incoming)),
    at: 12,
    id: 'signed',
    attempt: 4,
  });
  expect(load('reader', 'lava89:wm:wide', binding.project)).toMatchObject({
    base: canonical(structure(local)),
    pending: undefined,
    at: 12,
    id: 'signed',
  });
  kv.set('sync:reader:lava89:wm:wide', {
    base: canonical(record(local)),
    pending: canonical(record(remote)),
    at: 12,
    id: 'signed',
  });
  expect(load('reader', 'lava89:wm:wide', binding.project).pending).toBe(
    canonical(structure(remote)),
  );
  expect(binding.apply(record(remote))).toBe(true);
  expect(store.get('layout:main')).toEqual(localPresentation(remote, local));
  expect(watch).toHaveBeenCalledTimes(1);
});

it('persists focus per workspace and viewport scope', () => {
  const store = createWmStore('wide');
  store.space('main', 1).saveFocus?.('read');
  store.space('main', 2).saveFocus?.('other');
  store.dispose();
  const reopened = createWmStore('wide');
  const phone = createWmStore('phone');
  expect(reopened.space('main', 1).focus).toBe('read');
  expect(reopened.space('main', 2).focus).toBe('other');
  expect(phone.space('main', 1).focus).toBeUndefined();
  reopened.dispose();
  phone.dispose();
});
