import { afterEach, expect, it, vi } from 'vitest';
import type { PaneNode } from '../src/wm/layout.ts';
import { forgetStrips, strip } from '../src/wm/strip.ts';
import { createTouch } from '../src/wm/touch.ts';

let dispose = () => {};
afterEach(() => {
  dispose();
  forgetStrips();
  document.body.replaceChildren();
});

type Input = MouseEventInit & { pointerType?: 'mouse' | 'touch'; at?: number };

function send(target: HTMLElement, type: string, opts: Input = {}) {
  const { pointerType = 'mouse', at, ...rest } = opts;
  const init = { bubbles: true, cancelable: true, clientX: 170, clientY: 16, ...rest };
  const event = type.startsWith('pointer')
    ? new PointerEvent(type, { ...init, pointerType, pointerId: 1, isPrimary: true })
    : new MouseEvent(type, init);
  Object.defineProperty(event, 'isTrusted', { value: true });
  if (at !== undefined) Object.defineProperty(event, 'timeStamp', { value: at });
  target.dispatchEvent(event);
  return event;
}

function setup(tabCount = 1, lastRight = 140) {
  const tabs = Array.from({ length: tabCount }, () => document.createElement('div'));
  const tab = tabs.at(-1) as HTMLElement;
  const close = document.createElement('button');
  tab.append(close);
  vi.spyOn(tab, 'getBoundingClientRect').mockReturnValue(new DOMRect(24, 0, lastRight - 24, 32));
  const menu = document.createElement('button');
  const open = vi.fn();
  const focus = vi.fn();
  const bar = strip([menu], tabs, false, focus, open);
  vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 32));
  const blank = bar.querySelector<HTMLElement>('.tile-focus') as HTMLElement;
  const root: PaneNode = { type: 'pane', id: 'reader', tabs: ['docs'], active: 'docs' };
  const pane = document.createElement('div');
  pane.dataset.pane = root.id;
  pane.append(bar);
  const plus = document.createElement('button');
  plus.addEventListener('click', open);
  document.body.append(plus, pane);
  const current = createTouch(
    () => root,
    document.body,
    () => new Map([[root.id, pane]]),
    () => {},
  );
  dispose = current.dispose;
  return { blank, close, current, focus, menu, open, plus, tab };
}

function click(target: HTMLElement, detail = 1, opts: Input = {}) {
  send(target, 'pointerdown', opts);
  send(target, 'pointerup', opts);
  send(target, 'click', { detail, ...opts });
}

function tap(target: HTMLElement, at: number, clientX = 170) {
  click(target, 1, { pointerType: 'touch', clientX, at });
}

it('leaves a single mouse click in blank space inert and keeps keyboard focus activation', () => {
  const { blank, current, focus, open } = setup();
  expect(send(blank, 'mousedown').defaultPrevented).toBe(true);
  click(blank);
  click(blank, 1, { shiftKey: true });
  expect(open).not.toHaveBeenCalled();
  expect(focus).not.toHaveBeenCalled();
  expect(current.id()).toBe('');
  send(blank, 'click', { detail: 0 });
  expect(focus).toHaveBeenCalledOnce();
});

it('opens once on a mouse double-click after two blank presses', () => {
  const { blank, open } = setup();
  click(blank);
  click(blank, 2);
  expect(open).not.toHaveBeenCalled();
  send(blank, 'dblclick', { detail: 2 });
  send(blank, 'dblclick', { detail: 2 });
  expect(open).toHaveBeenCalledOnce();
});

it('keeps a single press on the plus button', () => {
  const { plus, open } = setup();
  click(plus);
  expect(open).toHaveBeenCalledOnce();
});

it('opens once after two nearby, timely touch taps', () => {
  const { blank, current, focus, open } = setup();
  tap(blank, 500);
  expect(open).not.toHaveBeenCalled();
  expect(focus).not.toHaveBeenCalled();
  expect(current.id()).toBe('');
  tap(blank, 680, 176);
  tap(blank, 750);
  expect(open).toHaveBeenCalledOnce();
});

it('does not pair touch taps across a pause or beyond the touch radius', () => {
  const { blank, open } = setup();
  tap(blank, 500, 148);
  tap(blank, 900, 148);
  tap(blank, 1000, 190);
  expect(open).not.toHaveBeenCalled();
});

it('ignores a double-click from a tab, close button or menu', () => {
  const { blank, close, menu, open, tab } = setup();
  for (const control of [tab, close, menu]) {
    click(control);
    click(control, 2);
    send(control, 'dblclick', { detail: 2 });
    // A sequence starting on a control can bubble with the strip as its common ancestor.
    click(blank, 2);
    send(blank, 'dblclick', { detail: 2 });
  }
  expect(open).not.toHaveBeenCalled();
});

it('discards a drag into blank space and a drag out and back', () => {
  const { blank, open, tab } = setup();
  click(blank);
  send(tab, 'pointerdown', { clientX: 88 });
  send(blank, 'pointerup');
  send(blank, 'click', { detail: 2 });
  send(blank, 'dblclick', { detail: 2 });
  click(blank);
  send(blank, 'pointerdown');
  send(blank, 'pointermove', { clientX: 195 });
  send(blank, 'pointerup');
  send(blank, 'click', { detail: 2 });
  send(blank, 'dblclick', { detail: 2 });
  expect(open).not.toHaveBeenCalled();
});

it('accepts the small blank remainder in a narrow strip filled with tabs', () => {
  const { blank, open } = setup(4, 194);
  const point = { clientX: 197 };
  click(blank, 1, point);
  expect(open).not.toHaveBeenCalled();
  click(blank, 2, point);
  send(blank, 'dblclick', { detail: 2, ...point });
  expect(open).toHaveBeenCalledOnce();
});

it('opens once on a touch double tap that iOS sends as dblclick without the second click', () => {
  const { blank, open } = setup();
  const touch = { pointerType: 'touch' as const };
  tap(blank, 500);
  send(blank, 'pointerdown', { ...touch, at: 640 });
  send(blank, 'pointerup', { ...touch, at: 680 });
  send(blank, 'dblclick', { detail: 2, ...touch });
  send(blank, 'dblclick', { detail: 2, ...touch });
  expect(open).toHaveBeenCalledOnce();
  tap(blank, 1500, 150);
  send(blank, 'pointerdown', { ...touch, clientX: 190, at: 1640 });
  send(blank, 'pointerup', { ...touch, clientX: 190, at: 1680 });
  send(blank, 'dblclick', { detail: 2, ...touch, clientX: 190 });
  expect(open).toHaveBeenCalledOnce();
});
