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
  narrow: false,
  canFold: true,
  setVertical: vi.fn(),
  own: [],
  close: vi.fn(),
  ...more,
});

it('starts the tile menu with New tab, then Maximize and Collapse only where the head has no buttons for them', () => {
  setLang('en');
  const add = vi.fn();
  const zoom = vi.fn();
  const wide = paneMenu(pane(), ops({ add, zoom }));
  expect(wide[0]?.label).toBe('New tab');
  expect(wide.some((i) => /^(Maximize|Collapse)/.test(i.label))).toBe(false);
  wide[0]?.run();
  expect(add).toHaveBeenCalledOnce();

  const narrow = paneMenu(pane(), ops({ zoom, narrow: true }));
  expect(narrow.slice(0, 3).map((i) => i.label)).toEqual([
    'New tab',
    'Maximize tile',
    'Collapse tile',
  ]);
  narrow[1]?.run();
  narrow[2]?.run();
  expect(zoom.mock.calls).toEqual([['max'], ['min']]);

  const kept = paneMenu(pane('max'), ops({ zoom, narrow: true, canFold: false }));
  expect(kept[1]?.label).toBe('Restore tile');
  expect(kept[2]?.disabled).toBe(true);
  expect(paneMenu(pane('min'), ops({ zoom, narrow: true, canFold: false }))[2]?.label).toBe(
    'Expand tile',
  );
  expect(
    paneMenu(pane('max'), ops({ zoom }))
      .slice(0, 3)
      .map((i) => i.label),
  ).toEqual(['New tab', 'Restore tile', 'Vertical tabs']);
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
