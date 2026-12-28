import { afterEach, expect, it, vi } from 'vitest';
import { h } from '../src/shared/h.ts';
import { bindRowPointer } from '../src/views/row-pointer.ts';
import { createRowMenuAnchor } from '../src/wm/menu-row-anchor.ts';
import { menuRowKey, openMenu, openPopover, popoverOpen } from '../src/wm/menus.ts';

function note(key: string, id = key) {
  return h('article', { 'data-key': key, 'data-note': id }, h('button', { class: 'a-more' }));
}
function act(key: string, id: string) {
  return h('div', { 'data-key': key }, h('button', { class: 'actx-more', 'data-act': id }));
}
function fixture() {
  const row = note('a');
  const list = h('div', { class: 'list' }, row);
  const view = h('div', { class: 'view' }, list);
  const layer = h('div');
  document.body.append(view, layer);
  return { row, list, view, layer, button: row.querySelector('button')! };
}
afterEach(() => {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.body.replaceChildren();
  vi.useRealTimers();
});

it('resolves a replaced exact post only in its own feed row', () => {
  const { button, list, row, view } = fixture();
  const tracked = createRowMenuAnchor(button)!;
  const duplicate = note('different-key', 'a');
  view.append(h('div', { class: 'list' }, note('a')));
  list.prepend(duplicate);
  expect(tracked.resolve()).toBe(button);
  const replacement = note('a');
  row.replaceWith(replacement);
  expect(tracked.resolve()).toBe(replacement.querySelector('button'));
  replacement.remove();
  expect(tracked.resolve()).toBeUndefined();
});

it('tells a reply from the note it answers in the same row', () => {
  const reply = () => {
    const row = note('a');
    row.prepend(h('div', { class: 'ref-acts', 'data-ref': 'p' }, h('button', { class: 'a-more' })));
    return row;
  };
  const { row, list } = fixture();
  row.remove();
  const first = reply();
  list.append(first);
  const buttons = () => [...list.querySelectorAll('button')];
  const [parent, own] = buttons().map((button) => createRowMenuAnchor(button)!);
  first.replaceWith(reply());
  expect(parent!.resolve()).toBe(buttons()[0]);
  expect(own!.resolve()).toBe(buttons()[1]);
});

it('does not retarget a grouped activity menu to another act in the same row', () => {
  const { list } = fixture();
  const first = act('group', 'original');
  list.append(first);
  const tracked = createRowMenuAnchor(first.querySelector('button')!)!;
  const same = act('group', 'original');
  first.replaceWith(same);
  expect(tracked.resolve()).toBe(same.querySelector('button'));
  same.replaceWith(act('group', 'newer'));
  expect(tracked.resolve()).toBeUndefined();
});

/** What an arrival does to a list: the scroll moves to keep the reader's place, then the row is drawn anew. */
async function arrival(view: HTMLElement, row?: HTMLElement, next?: HTMLElement) {
  await new Promise((r) => requestAnimationFrame(r));
  view.scrollTop += 100;
  view.dispatchEvent(new Event('scroll'));
  if (row && next) row.replaceWith(next);
  await new Promise((r) => requestAnimationFrame(r));
}

it('keeps a menu without a row open while a list moves by itself; a wheel outside closes it', async () => {
  const { button, view, layer } = fixture();
  openMenu(layer, button, [{ label: 'x', run: () => {} }]);
  await arrival(view);
  expect(popoverOpen()).toBe(true);
  view.dispatchEvent(new Event('wheel', { bubbles: true }));
  expect(popoverOpen()).toBe(false);
});

it('keeps a panel and what is typed in it when its row is drawn anew or leaves the list', async () => {
  const smile = () =>
    h('article', { 'data-key': 'a', 'data-note': 'a' }, h('button', { class: 'act a-smile' }));
  const { row, view, layer } = fixture();
  const first = smile();
  row.replaceWith(first);
  const field = h('input');
  const button = first.querySelector('button')!;
  button.focus();
  openPopover(layer, button, h('div', null, field), { panel: true, followRow: true });
  field.focus();
  field.value = 'cat';
  const next = smile();
  await arrival(view, first, next);
  expect(popoverOpen()).toBe(true);
  expect(menuRowKey(view)).toBe('a');
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe('cat');
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(document.activeElement).toBe(next.querySelector('button'));

  openPopover(layer, next.querySelector('button')!, h('div', null, field), {
    panel: true,
    followRow: true,
  });
  next.remove();
  await arrival(view);
  expect(popoverOpen()).toBe(true);
});

it('keeps the menu and focused item, restores focus to the replacement, and dismisses on removal', async () => {
  const { button, list, row, view, layer } = fixture();
  const run = vi.fn();
  button.focus();
  const items = [
    { label: 'first', run },
    { label: 'second', run },
  ];
  openMenu(layer, button, items, { followRow: true });
  const menu = layer.querySelector('.menu')!;
  const second = menu.querySelectorAll('button')[1]!;
  second.focus();
  await new Promise((r) => requestAnimationFrame(r));
  view.scrollTop = 100;
  view.dispatchEvent(new Event('scroll'));
  expect(popoverOpen()).toBe(true);
  const replacement = note('a');
  row.replaceWith(replacement);
  await new Promise((r) => requestAnimationFrame(r));
  expect(document.activeElement).toBe(second);
  expect(layer.querySelector('.menu')).toBe(menu);
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(popoverOpen()).toBe(false);
  expect(document.activeElement).toBe(replacement.querySelector('button'));
  openMenu(layer, replacement.querySelector('button')!, items, { followRow: true });
  replacement.remove();
  await new Promise((r) => requestAnimationFrame(r));
  expect(popoverOpen()).toBe(false);
  expect(list.children.length).toBe(0);
});

it('closes on a press beside it without opening the row there, and the next press opens it', () => {
  const { button, layer, row } = fixture();
  const open = vi.fn();
  bindRowPointer(row, 'button', open);
  const press = () => {
    row.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
    row.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
  };
  openMenu(layer, button, [{ label: 'x', run: () => {} }]);
  press();
  expect(popoverOpen()).toBe(false);
  expect(open).not.toHaveBeenCalled();
  press();
  expect(open).toHaveBeenCalledOnce();
});
