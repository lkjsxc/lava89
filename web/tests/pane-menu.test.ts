import { expect, it, vi } from 'vitest';
import { setLang } from '../src/shared/i18n.ts';
import type { PaneNode } from '../src/wm/layout.ts';
import { type PaneMenuOps, paneMenu } from '../src/wm/pane-menu.ts';

const pane = (zoom?: 'max' | 'min'): PaneNode => ({
  type: 'pane',
  id: 'a',
  tabs: ['home'],
  active: 'home',
  zoom,
});
const ops = (more: Partial<PaneMenuOps> = {}): PaneMenuOps => ({
  add: vi.fn(),
  canFold: true,
  setVertical: vi.fn(),
  own: [],
  close: vi.fn(),
  ...more,
});

it('starts the tile menu with New tab, then Maximize and Collapse at every width', () => {
  setLang('en');
  const add = vi.fn();
  const zoom = vi.fn();
  const open = paneMenu(pane(), ops({ add, zoom }));
  expect(open.slice(0, 4).map((i) => i.label)).toEqual([
    'New tab',
    'Maximize tile',
    'Collapse tile',
    'Vertical tabs',
  ]);
  expect(open[1]?.key).toBe('Alt+Shift+F');
  open[0]?.run();
  expect(add).toHaveBeenCalledOnce();
  open[1]?.run();
  open[2]?.run();
  expect(zoom.mock.calls).toEqual([['max'], ['min']]);

  const kept = paneMenu(pane('max'), ops({ zoom, canFold: false }));
  expect(kept[1]?.label).toBe('Restore tile');
  expect(kept[2]?.disabled).toBe(true);
  const folded = paneMenu(pane('min'), ops({ zoom }));
  expect(folded.slice(1, 3).map((i) => i.label)).toEqual(['Maximize tile', 'Expand tile']);
  zoom.mockClear();
  kept[1]?.run();
  folded[2]?.run();
  expect(zoom.mock.calls).toEqual([[], []]);
  // A lone tile has nothing to maximize or collapse into.
  expect(
    paneMenu(pane(), ops())
      .slice(0, 2)
      .map((i) => i.label),
  ).toEqual(['New tab', 'Vertical tabs']);
});

it('offers a checked Vertical tabs item that toggles', () => {
  setLang('en');
  const set = vi.fn();
  const off = paneMenu(pane(), ops({ setVertical: set }));
  expect(off[1]?.label).toBe('Vertical tabs');
  expect(off[1]?.lead).toBeUndefined();
  off[1]?.run();
  const on = paneMenu({ ...pane(), vtabs: true }, ops({ setVertical: set }));
  expect(on[1]?.lead?.textContent).toBe('✓');
  on[1]?.run();
  expect(set.mock.calls).toEqual([[true], [false]]);
});

it('does not offer splitting from the tile menu even with several tabs', () => {
  setLang('en');
  expect(
    paneMenu({ ...pane(), tabs: ['home', 'global'] }, ops()).map((item) => item.label),
  ).toEqual(['New tab', 'Vertical tabs', 'Reopen closed tab', 'Close tile']);
});
