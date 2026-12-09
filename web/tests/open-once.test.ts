// An item that already has a tab is brought to the front there instead of being opened twice (wm/open-tab.ts;
// owner Post 195876, 2026-12-10).
import { expect, it } from 'vitest';
import * as L from '../src/wm/layout.ts';
import { createOpener } from '../src/wm/open-tab.ts';

function opener(layout: L.LayoutNode, held: Record<string, object> = {}) {
  let root = layout;
  let n = 1;
  const shown: string[] = [];
  const revived: Record<string, object> = {};
  const o = createOpener({
    root: () => root,
    touched: () => '',
    touch: () => undefined,
    set: (next) => void (root = next),
    show: (tab) => void shown.push(tab),
    own: {
      fresh: (kind) => `${kind}~${++n}`,
      held: (tab) => held[tab] ?? {},
      unmount: () => undefined,
      revive: (tab, state) => ((revived[tab] = state ?? {}), true),
    },
  });
  return { o, shown, revived, root: () => root };
}
const tiles = (root: L.LayoutNode): string[] =>
  L.panes(root).map((p) => p.tabs.map((t) => (t === p.active ? `${t}*` : t)).join(' '));
const two = (a: string[], b: string[]): L.LayoutNode => L.split('row', [L.pane(a), L.pane(b)]);

it.each([
  ['thread', { id: 'n1', title: 'A' }, { id: 'n1', title: 'B', thread: {} }],
  ['thread', { ref: 'naddr1x' }, { ref: 'naddr1x' }],
  ['profile', { pubkey: 'p1' }, { pubkey: 'p1', title: 'Ann' }],
  ['hashtag', { tag: 'Photo' }, { tag: 'photo' }],
  ['channel', { id: 'c1' }, { id: 'c1' }],
])('a second %s open fronts the tab it already has, in its own tile', (kind, state, held) => {
  const x = opener(two(['home'], [kind, 'docs'].reverse()), { [kind]: held });
  for (const opts of [{}, { split: true }]) {
    x.o.from('home')(kind, state, opts);
    expect(tiles(x.root())).toEqual(['home*', `docs ${kind}*`]);
  }
  expect(x.shown).toEqual([kind, kind]);
});

it('behind, an already open item stays where it is', () => {
  const x = opener(L.pane(['home', 'thread']), { thread: { id: 'n1' } });
  x.o.from('home')('thread', { id: 'n1' }, { background: true });
  expect(tiles(x.root())).toEqual(['home* thread']);
  expect(x.shown).toEqual([]);
});

it('a reply pressed on an open note brings its tab with the reply field wanted', () => {
  const x = opener(L.pane(['home', 'thread']), { thread: { id: 'n1', thread: { open: ['x'] } } });
  x.o.from('home')('thread', { id: 'n1', reply: true });
  expect(x.revived.thread).toEqual({ id: 'n1', thread: { open: ['x'] }, reply: true });
  expect(tiles(x.root())).toEqual(['home thread*']);
});

it('another item, or a kind that names none, opens a new tab', () => {
  const x = opener(L.pane(['home', 'thread']), { thread: { id: 'n1' } });
  x.o.from('home')('thread', { id: 'n2' });
  x.o.from('home')('hashtag', { tag: 'a' });
  x.o.from('home')('home');
  expect(tiles(x.root())).toEqual(['home home~4* hashtag~3 thread~2 thread']);
});
