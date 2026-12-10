// Opening an item that already has a tab opens it again in a new tab, as before v0.4.148: bringing the open tab
// forward was withdrawn (owner Post 198021, 2026-12-10). A zap's target keeps its one Zap tab (wm/open-tab.ts).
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
])('a second %s open opens a new tab beside the one it already has', (kind, state, held) => {
  const x = opener(L.pane(['home', kind]), { [kind]: held });
  x.o.from('home')(kind, state);
  expect(tiles(x.root())).toEqual([`home ${kind}~2* ${kind}`]);
  expect(x.shown).toEqual([]);
});

it("a zap's target fronts the Zap tab it already has", () => {
  const x = opener(two(['home'], ['zap', 'docs']), { zap: { zapTarget: 'n1' } });
  x.o.from('home')('zap', { zapTarget: 'n1' });
  expect(tiles(x.root())).toEqual(['home*', 'zap* docs']);
  expect(x.shown).toEqual(['zap']);
});
