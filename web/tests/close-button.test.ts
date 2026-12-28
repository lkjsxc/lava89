import { type PaneNode, pane, type SplitNode } from 'lava89-tiles';
import { expect, it, vi } from 'vitest';
import { closingTile, createBarClose } from '../src/wm/bar-close.ts';
import { closeButton } from '../src/wm/strip.ts';

const click = (el: HTMLElement, detail: number): void =>
  void el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));

it('closes only on a press that began on the ×, or from the keyboard', () => {
  const run = vi.fn();
  const x = closeButton(() => 1, run).el;
  document.body.append(x);
  // A tap on the tab's name whose click lands here after the bar scrolled under the finger.
  click(x, 1);
  expect(run).not.toHaveBeenCalled();
  x.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  click(x, 1);
  expect(run).toHaveBeenCalledTimes(1);
  // The press is used up by its click.
  click(x, 1);
  expect(run).toHaveBeenCalledTimes(1);
  // Enter or Space (detail 0) still closes.
  click(x, 0);
  expect(run).toHaveBeenCalledTimes(2);
  x.remove();
});

const tile = (id: string, tabs: string[], zoom?: 'min' | 'max'): PaneNode => ({
  ...pane(tabs),
  id,
  ...(zoom ? { zoom } : {}),
});
const row = (...children: PaneNode[]): SplitNode => ({
  type: 'split',
  id: 's',
  dir: 'row',
  children,
  sizes: children.map(() => 1 / children.length),
});

it("aims the bar's × at the open tile in use, never at one that shows nothing", () => {
  const home = tile('a', ['home']);
  const post = tile('b', ['compose']);
  expect(closingTile(row(home, post), post)?.id).toBe('b');
  // The tile in use is folded: the only open one, but no guess between two.
  const folded = tile('b', ['compose'], 'min');
  expect(closingTile(row(home, folded), folded)?.id).toBe('a');
  expect(closingTile(row(home, tile('c', ['docs']), folded), folded)).toBeUndefined();
  // A tile that fills the workspace hides the one last used.
  expect(closingTile(row(tile('a', ['home'], 'max'), post), post)?.id).toBe('a');
  // A lone New tab would only come back; beside another tile, or among tabs, it closes.
  const blank = tile('n', ['new']);
  expect(closingTile(blank, blank)).toBeUndefined();
  expect(closingTile(row(home, blank), blank)?.id).toBe('n');
});

it("names the tab the bar's × closes and never counts presses across two tabs", () => {
  const close = vi.fn();
  const bar = createBarClose(() => 2);
  document.body.append(bar.el);
  bar.show('home', 'Home', close);
  expect(bar.el.getAttribute('aria-label')).toBe('Close tab: Home');
  click(bar.el, 0);
  expect(bar.el.classList.contains('arming')).toBe(true);
  bar.show('docs', 'Documentation', close);
  expect(bar.el.classList.contains('arming')).toBe(false);
  click(bar.el, 0);
  expect(close).not.toHaveBeenCalled();
  // A redraw of the same tab keeps the count.
  bar.show('docs', 'Documentation', close);
  click(bar.el, 0);
  expect(close).toHaveBeenCalledExactlyOnceWith('docs');
  bar.show(undefined);
  expect((bar.el as HTMLButtonElement).disabled).toBe(true);
  bar.el.remove();
});
