// A tile head holds "…" and, only while the tile is maximized or collapsed, one indigo button that undoes it
// (owner, Post 244263: Maximize and Collapse live in "…"; the head was too cramped for both).
import { afterEach, expect, it, vi } from 'vitest';
import { setLang } from '../src/shared/i18n.ts';
import type { LayoutNode, PaneNode, SplitNode, Zoom } from '../src/wm/layout.ts';
import { type RenderCtx, renderLayout } from '../src/wm/render.ts';
import { forgetStrips } from '../src/wm/strip.ts';

afterEach(() => {
  forgetStrips();
  document.body.replaceChildren();
});

const pane = (id: string, zoom?: Zoom): PaneNode => ({
  type: 'pane',
  id,
  tabs: [id === 'a' ? 'home' : 'settings'],
  active: id === 'a' ? 'home' : 'settings',
  zoom,
});
const split = (a?: Zoom, b?: Zoom): SplitNode => ({
  type: 'split',
  id: 's',
  dir: 'row',
  children: [pane('a', a), pane('b', b)],
  sizes: [0.5, 0.5],
});
const ctx = (onZoom = vi.fn()): RenderCtx => ({
  title: (view) => view,
  person: () => undefined,
  onTabDown: vi.fn(),
  onTabClick: vi.fn(),
  onClose: vi.fn(),
  onNewTab: vi.fn(),
  closeClicks: () => 1,
  onPaneMenu: vi.fn(),
  onZoom,
  canFold: () => true,
  onHandleDown: vi.fn(),
});
const head = (root: LayoutNode, c = ctx()) => {
  const out = renderLayout(root, c);
  document.body.append(out.el);
  return (id: string) => {
    const strip = out.el.querySelector(`[data-pane="${id}"] > .strip`) as HTMLElement;
    return Array.from(strip.querySelectorAll<HTMLButtonElement>('button.icon'));
  };
};

it('draws no zoom button on an ordinary tile, at any width', () => {
  setLang('en');
  const buttons = head(split());
  for (const id of ['a', 'b']) {
    expect(buttons(id).map((b) => b.title)).toEqual(['Tile menu']);
  }
});

it('keeps one indigo Restore button on a maximized tile, right after "…"', () => {
  setLang('en');
  const onZoom = vi.fn();
  const buttons = head(split('max'), ctx(onZoom));
  const [menu, restore, ...rest] = buttons('a');
  expect(menu?.title).toBe('Tile menu');
  expect(restore?.classList.contains('zoom')).toBe(true);
  expect(restore?.title).toBe('Restore tile (Esc)');
  expect(restore?.getAttribute('aria-label')).toBe('Restore tile (Esc)');
  expect(restore?.querySelector('.i-unfill')).not.toBeNull();
  expect(rest).toEqual([]);
  restore?.click();
  expect(onZoom.mock.calls).toEqual([[expect.objectContaining({ id: 'a' })]]);
});

it('keeps one indigo Expand button on a collapsed tile, and none beside it', () => {
  setLang('en');
  const onZoom = vi.fn();
  const buttons = head(split('min'), ctx(onZoom));
  const folded = buttons('a');
  expect(folded.map((b) => b.title)).toEqual(['Tile menu', 'Expand tile']);
  expect(folded[1]?.querySelector('.i-unfold')).not.toBeNull();
  expect(buttons('b').map((b) => b.title)).toEqual(['Tile menu']);
  folded[1]?.click();
  expect(onZoom.mock.calls).toEqual([[expect.objectContaining({ id: 'a' })]]);
});

it('draws no zoom button on a lone tile', () => {
  setLang('en');
  expect(head(pane('a'))('a').map((b) => b.title)).toEqual(['Tile menu']);
});
