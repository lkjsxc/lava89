import { expect, it } from 'vitest';
import { type LayoutNode, panes, setVerticalTabs } from '../src/wm/layout.ts';
import { parseLayout } from '../src/wm/layout-parse.ts';
import { insertAtColumn } from '../src/wm/tab-drag.ts';

const two: LayoutNode = {
  type: 'split',
  id: 's',
  dir: 'row',
  sizes: [0.5, 0.5],
  children: [
    { type: 'pane', id: 'a', tabs: ['home'], active: 'home' },
    { type: 'pane', id: 'b', tabs: ['global'], active: 'global' },
  ],
};
const flags = (root: LayoutNode): Record<string, boolean> =>
  Object.fromEntries(panes(root).map((p) => [p.id, p.vtabs === true]));

it('keeps vertical tabs per tile through saving and loading, and turns them off again', () => {
  const on = setVerticalTabs(two, 'a', true);
  expect(flags(on)).toEqual({ a: true, b: false });
  const loaded = parseLayout(JSON.parse(JSON.stringify(on)));
  expect(loaded && flags(loaded)).toEqual({ a: true, b: false });
  expect(flags(setVerticalTabs(on, 'a', false))).toEqual({ a: false, b: false });
});

it('finds the insertion index and caret in a column of tabs', () => {
  const rect = (top: number) => ({ top, bottom: top + 28, height: 28 }) as DOMRect;
  const tabs = [rect(40), rect(68), rect(96)];
  expect(insertAtColumn(tabs, 45)).toEqual([0, 40]);
  expect(insertAtColumn(tabs, 90)).toEqual([2, 96]);
  expect(insertAtColumn(tabs, 200)).toEqual([3, 124]);
});
