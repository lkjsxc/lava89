import { expect, it, vi } from 'vitest';
import { setLang } from '../src/shared/i18n.ts';
import type { PaneNode } from '../src/wm/layout.ts';
import { paneMenu } from '../src/wm/pane-menu.ts';

const pane = (zoom?: 'max' | 'min'): PaneNode => ({
  type: 'pane',
  id: 'a',
  tabs: ['home'],
  active: 'home',
  zoom,
});

it('starts the tile menu with New tab, then Maximize and Collapse only where the head has no buttons for them', () => {
  setLang('en');
  const add = vi.fn();
  const zoom = vi.fn();
  const wide = paneMenu(pane(), { add, canFold: true, own: [], split: vi.fn(), close: vi.fn() });
  expect(wide[0]?.label).toBe('New tab');
  expect(wide.some((i) => /^(Maximize|Collapse)/.test(i.label))).toBe(false);
  wide[0]?.run();
  expect(add).toHaveBeenCalledOnce();

  const narrow = paneMenu(pane(), {
    add,
    zoom,
    canFold: true,
    own: [],
    split: vi.fn(),
    close: vi.fn(),
  });
  expect(narrow.slice(0, 3).map((i) => i.label)).toEqual([
    'New tab',
    'Maximize tile',
    'Collapse tile',
  ]);
  narrow[1]?.run();
  narrow[2]?.run();
  expect(zoom.mock.calls).toEqual([['max'], ['min']]);

  const kept = paneMenu(pane('max'), {
    add,
    zoom,
    canFold: false,
    own: [],
    split: vi.fn(),
    close: vi.fn(),
  });
  expect(kept[1]?.label).toBe('Show all tiles');
  expect(kept[2]?.disabled).toBe(true);
  const folded = paneMenu(pane('min'), {
    add,
    zoom,
    canFold: false,
    own: [],
    split: vi.fn(),
    close: vi.fn(),
  });
  expect(folded[2]?.label).toBe('Expand tile');
});
