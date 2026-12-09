// A view that sends the reader to one Settings entry goes to the Settings tab already open (wm/open-tab.ts).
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
const row = (...tiles: string[][]): L.LayoutNode =>
  L.split(
    'row',
    tiles.map((t) => L.pane(t)),
  );
const tiles = (root: L.LayoutNode): string[] =>
  L.panes(root).map((p) => p.tabs.map((t) => (t === p.active ? `${t}*` : t)).join(' '));

it('Choose relays goes to the open Settings at that entry, in its own tile, with no second Settings', () => {
  const x = opener(row(['messages'], ['settings', 'account']), { settings: { search: 'mute' } });
  x.o.from('messages')('settings', { at: 'dmRelays', search: '' });
  expect(x.revived.settings).toEqual({ at: 'dmRelays', search: '' });
  expect(x.shown).toEqual(['settings']);
  expect(tiles(x.root())).toEqual(['messages*', 'settings* account']);
});

it('Edit relays clears a search left in the open Settings, so the relay list is there', () => {
  const x = opener(L.pane(['relays', 'settings']), { settings: { search: 'mute', other: 1 } });
  x.o.from('relays')('settings', { at: 'set.relayList' });
  expect(x.revived.settings).toEqual({ other: 1, search: '', at: 'set.relayList' });
  expect(tiles(x.root())).toEqual(['relays settings*']);
});

it('with no Settings open, the entry opens a Settings tab right after the tab it came from', () => {
  const x = opener(L.pane(['messages', 'home']));
  x.o.from('messages')('settings', { at: 'dmRelays' });
  expect(Object.keys(x.revived)).toEqual([]);
  expect(tiles(x.root())).toEqual(['messages settings~2* home']);
});
