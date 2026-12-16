import type { LayoutNode } from 'lava89-tiles';
import { localPresentation, sharedLayout } from 'lava89-tiles/presentation';
import { expect, it } from 'vitest';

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
