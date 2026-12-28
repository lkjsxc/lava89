import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createFlow, USE_MS } from '../src/views/feed-flow.ts';
import type { Keeper, Place } from '../src/views/feed-place.ts';

const scene = () => {
  const el = document.createElement('div');
  const list = document.createElement('div');
  el.append(list);
  document.body.append(el);
  let place: Place | undefined;
  const toTop = vi.fn(() => void (el.scrollTop = 0));
  const keeper = { get: () => place } as Keeper;
  const flow = createFlow({ el, list, keeper: () => keeper, follows: () => true, toTop });
  /** Posts land above while the list is held: the keeper scrolls to keep the row in place. */
  const land = (): void => {
    const settled = flow.draw();
    if (flow.using()) (el.scrollTop = 120), (place = { key: 'a', off: 0 });
    settled();
  };
  return { el, list, flow, toTop, land, move: (next: Place) => void (place = next) };
};
beforeEach(() => void vi.useFakeTimers());
afterEach(() => (vi.useRealTimers(), vi.unstubAllGlobals(), document.body.replaceChildren()));

it('goes back up once the reader has let go', () => {
  const s = scene();
  expect(s.flow.using()).toBe(false);
  s.el.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse' }));
  expect(s.flow.using()).toBe(true);
  s.land();
  vi.advanceTimersByTime(USE_MS - 600);
  expect(s.toTop).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1200);
  expect(s.toTop).toHaveBeenCalledOnce();
  s.flow.dispose();
});

it('leaves a reader who scrolled elsewhere where they are', () => {
  const s = scene();
  s.el.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse' }));
  s.land();
  s.move({ key: 'b', off: -20 });
  vi.advanceTimersByTime(USE_MS * 3);
  expect(s.toTop).not.toHaveBeenCalled();
  s.flow.dispose();
});

it('holds for as long as a reply is being typed', () => {
  const s = scene();
  const field = document.createElement('textarea');
  s.list.append(field);
  field.focus();
  s.land();
  vi.advanceTimersByTime(USE_MS * 4);
  expect(s.toTop).not.toHaveBeenCalled();
  field.blur();
  vi.advanceTimersByTime(600);
  expect(s.toTop).toHaveBeenCalledOnce();
  s.flow.dispose();
});

it('leaves a list that is put back at its saved place after a reload where it is', () => {
  const s = scene();
  s.move({ key: 'saved', off: 41 });
  const settled = s.flow.draw(); // the first rows: the scroll is still 0, the place is not
  s.el.scrollTop = 900;
  settled();
  vi.advanceTimersByTime(USE_MS * 2);
  expect(s.toTop).not.toHaveBeenCalled();
  s.flow.dispose();
});

/** A list with real places: rows 100 px high, a slide that can be stopped half way, and the observer's turn by hand. */
const placed = () => {
  let heard: (() => void) | undefined;
  let due = false;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(done: () => void) {
        heard = done;
      }
      observe = () => void (due = true);
      unobserve = () => {};
      disconnect = () => {};
    },
  );
  const s = scene();
  let shift = 0;
  const slides: number[] = [];
  Object.defineProperty(s.el, 'clientHeight', { value: 800 });
  s.el.getBoundingClientRect = () => new DOMRect(0, 0, 300, 800);
  s.list.animate = ((frames: { translate: string }[]) => {
    shift = Number.parseFloat(frames[0]?.translate.split(' ')[1] ?? '0');
    slides.push(shift);
    return { cancel: () => void (shift = 0) };
  }) as unknown as typeof s.list.animate;
  const row = (): HTMLElement => {
    const el = document.createElement('div');
    el.getBoundingClientRect = () =>
      new DOMRect(0, [...s.list.children].indexOf(el) * 100 + shift, 300, 100);
    return el;
  };
  s.list.append(row(), row());
  const frame = (): void => void (due && ((due = false), heard?.()));
  frame();
  return {
    ...s,
    slides,
    frame,
    /** The slide so far: what is left of it to go. */
    left: (px: number) => void (shift = -px),
    draw(arrives: boolean) {
      const settled = s.flow.draw();
      if (arrives) s.list.prepend(row()), (due = true);
      settled();
    },
  };
};

it('slides a post in when the list is drawn twice before the slide begins', () => {
  const s = placed();
  s.draw(true);
  s.draw(false);
  s.frame();
  expect(s.slides).toEqual([-100]);
  s.flow.dispose();
});

it('goes on with a slide from where it was when the list is drawn again', () => {
  const s = placed();
  s.draw(true);
  s.frame();
  s.left(60);
  s.draw(false);
  s.frame();
  expect(s.slides).toEqual([-100, -60]);
  // A quiet redraw of a list at rest starts none.
  s.left(0);
  s.draw(false);
  s.frame();
  expect(s.slides).toHaveLength(2);
  s.flow.dispose();
});
