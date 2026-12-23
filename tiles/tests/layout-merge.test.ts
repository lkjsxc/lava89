import { expect, it } from 'vitest';
import {
  type LayoutNode,
  mergeLayouts,
  moveView,
  panes,
  removeView,
  resize,
  type SplitNode,
  views,
  type Zone,
} from '../src/index.js';

const pane = (id: string, ...tabs: string[]): LayoutNode => ({
  type: 'pane',
  id,
  tabs,
  active: tabs[0] ?? '',
});
const base: LayoutNode = {
  type: 'split',
  id: 's',
  dir: 'row',
  sizes: [0.5, 0.5],
  children: [pane('l', 'a', 'b', 'c'), pane('r', 'd', 'e')],
};
const tabs = (n: LayoutNode | null) => (n ? panes(n).map((p) => p.tabs.join('')) : []);

it('takes the side that changed', () => {
  const moved = moveView(base, 'b', 'r', 'center', 0);
  expect(tabs(mergeLayouts(base, base, moved))).toEqual(['ac', 'bde']);
  expect(tabs(mergeLayouts(base, moved, base))).toEqual(['ac', 'bde']);
});
it('carries over a new tile with its place, identity and tabs', () => {
  const split = moveView(moveView(base, 'b', 'r', 'top'), 'c', 'r', 'center', 0);
  const tile = panes(split).find((p) => p.tabs[0] === 'b')?.id;
  const both = moveView(split, 'e', tile ?? '', 'center', 1);
  const merged = mergeLayouts(base, moveView(base, 'a', 'l', 'center', 3), both);
  expect(tabs(merged)).toEqual(['a', 'be', 'cd']);
  expect(merged && panes(merged)[1]?.id).toBe(tile);
});
it('joins a close, a reorder and a resize', () => {
  const mine = removeView(base, 'd') as LayoutNode;
  const sized = resize(base, base as SplitNode, [0.2, 0.8]);
  const theirs = moveView(sized, 'c', 'l', 'center', 0);
  const merged = mergeLayouts(base, mine, theirs);
  expect(tabs(merged)).toEqual(['cab', 'e']);
  expect(merged).toMatchObject({ sizes: [0.2, 0.8] });
});
it('leaves a tab where it was just reordered', () => {
  const mine = moveView(base, 'b', 'l', 'center', 0);
  const theirs = moveView(moveView(base, 'b', 'r', 'center', 0), 'c', 'r', 'center', 0);
  expect(tabs(mergeLayouts(base, mine, theirs))).toEqual(['ba', 'cde']);
});
it('keeps the other shape whole when only weights changed here', () => {
  const mine = resize(base, base as SplitNode, [0.2, 0.8]);
  const theirs = moveView(moveView(base, 'b', 'r', 'bottom'), 'a', 'l', 'top');
  const merged = mergeLayouts(base, mine, theirs) as SplitNode;
  expect(tabs(merged)).toEqual(tabs(theirs));
});
it('keeps this shape when the other side shares no tile, and a close through a reorder', () => {
  const mine = moveView(base, 'a', 'r', 'center', 0);
  const reset = pane('fresh', 'b', 'c', 'd', 'e', 'a', 'n');
  expect(tabs(mergeLayouts(base, mine, reset))).toEqual(['bcn', 'ade']);
  const swapped = moveView(base, 'e', 'r', 'center', 0);
  const closed = removeView(base, 'e') as LayoutNode;
  expect(tabs(mergeLayouts(base, swapped, closed))).toEqual(['abc', 'd']);
});
it('never loses or repeats a tab, whatever both sides moved', () => {
  let seed = 7;
  const pick = (n: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  const zones: Zone[] = ['center', 'left', 'right', 'top', 'bottom'];
  const shuffle = (root: LayoutNode, times: number) => {
    let out = root;
    for (let i = 0; i < times; i++) {
      const all = panes(out);
      const to = all[pick(all.length)]?.id ?? '';
      out = moveView(out, views(out)[pick(5)] ?? '', to, zones[pick(5)] ?? 'center');
    }
    return out;
  };
  for (let i = 0; i < 2000; i++) {
    const from = shuffle(base, pick(4));
    const merged = mergeLayouts(from, shuffle(from, 1 + pick(4)), shuffle(from, 1 + pick(4)));
    expect(merged && views(merged).sort().join('')).toBe('abcde');
    const ids = merged ? panes(merged).map((p) => p.id) : [];
    expect(new Set(ids).size).toBe(ids.length);
  }
});
