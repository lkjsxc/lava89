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
afterEach(() => (vi.useRealTimers(), document.body.replaceChildren()));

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
