import { inspectLayout, parseLayout } from 'lava89-tiles';
import { expect, it } from 'vitest';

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
