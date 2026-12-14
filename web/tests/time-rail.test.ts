import { expect, it, vi } from 'vitest';
import { localZone } from '../src/shared/format.ts';
import { openPopover, popoverOpen } from '../src/wm/menus.ts';

import { month, setup } from './time-rail-fixture.ts';

it.each(['click', 'drag'])(
  'returns to the original row and offset after a loaded rail %s',
  (mode) => {
    const x = setup();
    x.pointer(x.track, 'pointerdown', mode === 'drag' ? 10 : 190);
    if (mode === 'drag') x.pointer(x.track, 'pointermove', 190);
    x.pointer(x.track, 'pointerup', 190);
    expect(x.set.mock.lastCall?.[0]).toEqual({ key: 'n2', off: 0 });
    expect(x.el.querySelector('.time-return')).toBeNull(); // nothing is left on the rail (Post 233956)
    expect(x.key('Backspace').defaultPrevented).toBe(true);
    expect(x.set.mock.lastCall?.[0]).toEqual({ key: 'n1', off: -12 });
    expect(x.key('Backspace').defaultPrevented).toBe(false);
    expect(x.seek).not.toHaveBeenCalled();
  },
);

it.each(['Home', 'End'])('returns from loaded %s navigation with Backspace', (key) => {
  const x = setup();
  expect(x.key(key).defaultPrevented).toBe(true);
  expect(x.set.mock.lastCall?.[0]).toEqual({ key: key === 'Home' ? 'n0' : 'n2', off: 0 });
  expect(x.key('Backspace').defaultPrevented).toBe(true);
  expect(x.set.mock.lastCall?.[0]).toEqual({ key: 'n1', off: -12 });
  expect(x.key('Backspace').defaultPrevented).toBe(false);
});

it('takes Home to the live window head while the last finished ordinal map is stale', () => {
  const x = setup({ positions: [{ key: 'n1', month, offset: 0 }] }, { head: () => 'n0' });
  x.key('Home');
  expect(x.set.mock.lastCall?.[0]).toEqual({ key: 'n0', off: 0 });
});

it('reconciles a loaded replay head before seating the confirmed newest row', () => {
  let head = 'n1';
  const x = setup({ positions: [{ key: 'n0', month, offset: 0 }] }, { head: () => head });
  x.key('Home');
  expect(x.set.mock.lastCall?.[0]).toEqual({ key: 'n1', off: 0 });
  expect(x.seek.mock.calls).toEqual([['top']]);
  vi.advanceTimersByTime(16);
  head = 'n0';
  x.rail.window();
  x.rail.timeline({
    supported: true,
    months: [{ at: month, count: 3 }],
    positions: [],
    newest: month,
    oldest: month,
    older: false,
  });
  vi.advanceTimersByTime(16);
  expect(x.set.mock.lastCall?.[0]).toEqual({ key: 'n0', off: 0 });
  expect(x.seek).toHaveBeenCalledTimes(1);
});

it('requests the live head when the first ordinal belongs to an older window', () => {
  let head: string | undefined;
  const x = setup({ positions: [{ key: 'n1', month, offset: 0 }] }, { head: () => head });
  x.key('Home');
  expect(x.seek).toHaveBeenCalledWith('top');
  head = 'n0';
  x.rail.window();
  x.rail.timeline({
    supported: true,
    months: [{ at: month, count: 3 }],
    positions: [],
    newest: month,
    oldest: month,
    older: false,
  });
  vi.advanceTimersByTime(16);
  expect(x.set.mock.lastCall?.[0]).toEqual({ key: 'n0', off: 0 });
});

it('returns by reading key when arrivals move the saved ordinal off the position map', () => {
  const x = setup();
  x.key('End');
  x.rail.timeline({
    supported: true,
    months: [{ at: month, count: 4 }],
    positions: [{ key: 'n2', month, offset: 3 }],
    newest: month,
    oldest: month,
    older: true,
  });
  x.key('Backspace');
  expect(x.set.mock.lastCall?.[0]).toEqual({ key: 'n1', off: -12 });
  expect(x.seek).not.toHaveBeenCalled();
});

it('leaves Home and End with an open button-based popover, then resumes after close', () => {
  const x = setup();
  const panel = document.createElement('div');
  const button = document.createElement('button');
  panel.append(button);
  const close = openPopover(document.body, x.el, panel);
  button.focus();
  for (const key of ['Home', 'End']) {
    const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    button.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
    expect(popoverOpen()).toBe(true);
  }
  expect(x.set).not.toHaveBeenCalled();
  expect(x.seek).not.toHaveBeenCalled();
  close();
  expect(x.key('End').defaultPrevented).toBe(true);
  expect(x.set).toHaveBeenCalled();
});

it('keeps the rail when an exact count is unavailable', () => {
  const x = setup({ supported: false, months: [], positions: [] });
  expect(x.track.hidden).toBe(false);
  expect(x.track.classList.contains('plain')).toBe(true);
  x.rail.reset();
  vi.advanceTimersByTime(16);
  expect(x.track.hidden).toBe(false);
});

// Three local days, one note each, in the page's zone; and a fourth, older, whose notes are not loaded.
const day = (i: number) => ({
  at: month - i * 86_400_000,
  month,
  offset: i,
  count: i === 3 ? 97 : 1,
});
const dated = {
  months: [{ at: month, count: 100 }],
  days: [0, 1, 2, 3].map(day),
  zone: localZone(),
};

it('steps a day with ] and [, returns with Backspace, and says each landing once', () => {
  const x = setup(dated);
  const live = x.el.querySelector<HTMLElement>('[aria-live]')!;
  expect(x.key(']').defaultPrevented).toBe(true);
  expect(x.set.mock.lastCall?.[0]).toEqual({ key: 'n2', off: 0 });
  expect(live.textContent).toMatch(/^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/);
  expect(x.key('[').defaultPrevented).toBe(true);
  expect(x.set.mock.lastCall?.[0]).toEqual({ key: 'n1', off: 0 });
  expect(x.key('Backspace').defaultPrevented).toBe(true);
  expect(x.set.mock.lastCall?.[0]).toEqual({ key: 'n2', off: -12 }); // exactly where the last jump started
  expect(x.key('Backspace').defaultPrevented).toBe(false); // nowhere to return to
  x.key('['), x.key('[');
  expect(x.set.mock.lastCall?.[0]).toEqual({ key: 'n0', off: 0 });
  expect(x.key('[').defaultPrevented).toBe(false); // the newest day: nothing newer
  const field = document.createElement('input');
  x.el.append(field);
  const typed = new KeyboardEvent('keydown', { key: ']', bubbles: true, cancelable: true });
  field.dispatchEvent(typed);
  expect(typed.defaultPrevented).toBe(false);
});

it.each(['touch', 'mouse'])(
  'a %s tap on a place still loading keeps the grip there, dimmed, with no line, until it lands',
  (pointerType) => {
    // Post 233956: the grip went back to the old place until the rows came (a snap-back), and a line marked the target.
    const x = setup(dated);
    const grip = x.el.querySelector<HTMLElement>('.time-grip')!;
    const line = x.el.querySelector<HTMLElement>('.time-hover')!;
    const rest = Number.parseFloat(grip.style.top);
    x.pointer(x.track, 'pointerdown', 190, pointerType);
    x.pointer(x.track, 'pointerup', 190, pointerType);
    x.track.dispatchEvent(new PointerEvent('pointerleave'));
    expect(x.seek).toHaveBeenCalledTimes(1);
    for (const wait of [16, 500]) {
      vi.advanceTimersByTime(wait);
      expect(x.track.classList.contains('seeking')).toBe(true);
      expect(Number.parseFloat(grip.style.top)).toBeGreaterThan(rest + 100);
      expect(line.hidden).toBe(true);
    }
    expect(x.el.querySelector('.scrub')).toBeNull();
    x.rail.window();
    x.rail.timeline({
      ...dated,
      supported: true,
      positions: [{ key: 'n2', month, offset: 90 }],
      anchor: 'n2',
      newest: month,
      oldest: month,
      older: false,
    });
    vi.advanceTimersByTime(16);
    expect(x.set.mock.lastCall?.[0]).toEqual({ key: 'n2', off: 0 });
    expect(x.track.classList.contains('seeking')).toBe(false);
    expect(Number.parseFloat(grip.style.top)).toBeGreaterThan(rest + 100);
  },
);

it('draws a hover line for a fine pointer, and keeps marks still while held', () => {
  const x = setup(dated);
  const line = x.el.querySelector<HTMLElement>('.time-hover')!;
  x.pointer(x.track, 'pointermove', 20);
  expect(line.hidden).toBe(false);
  vi.advanceTimersByTime(1000);
  expect(line.hidden).toBe(false);
  expect(x.track.hidden).toBe(false);
  x.pointer(x.track, 'pointermove', 21);
  x.track.dispatchEvent(new PointerEvent('pointerleave'));
  vi.advanceTimersByTime(16);
  expect(line.hidden).toBe(true);
  const marks = x.el.querySelector<HTMLElement>('.time-marks')!;
  const lens = x.el.querySelector('.time-lens')!;
  expect(lens.children).toHaveLength(0);
  x.pointer(x.track, 'pointerdown', 20);
  expect(lens.querySelector('.time-month')).not.toBeNull();
  const before = marks.innerHTML;
  const old = Date.UTC(2020, 0);
  x.rail.timeline({
    ...{ positions: [], supported: true, newest: month, oldest: old, older: false },
    months: [...dated.months, { at: old, count: 9 }],
    days: [...dated.days, { at: old, month: old, offset: 0, count: 9 }],
    zone: dated.zone,
  });
  vi.advanceTimersByTime(16);
  expect(marks.innerHTML).toBe(before);
  x.pointer(x.track, 'pointerup', 20);
  expect(marks.innerHTML).not.toBe(before);
  expect(lens.children).toHaveLength(0);
});

it('keeps the grip visible at rest, under a held finger and after the jump', () => {
  const x = setup();
  const grip = x.el.querySelector<HTMLElement>('.time-grip')!;
  expect(x.track.hidden || grip.hidden).toBe(false);
  x.pointer(x.track, 'pointerdown', 100, 'touch');
  expect(grip.hidden).toBe(false);
  expect(grip.style.top).toBe('100px');
  expect(x.track.classList.contains('held')).toBe(true);
  x.pointer(x.track, 'pointermove', 2, 'touch');
  expect(grip.style.top).toBe('20px');
  x.pointer(x.track, 'pointerup', 2, 'touch');
  expect(grip.hidden).toBe(false);
  vi.advanceTimersByTime(1000);
  expect(grip.hidden).toBe(false);
  expect(x.track.classList.contains('held')).toBe(false);
});

it('cancels touches on the rail and its grip so the list cannot take the drag, and leaves the list its own', () => {
  const x = setup();
  const target = x.el.querySelector<HTMLElement>('.time-grip-target')!;
  const touch = (on: HTMLElement, type: string) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    on.dispatchEvent(e);
    return e.defaultPrevented;
  };
  for (const on of [x.track, target])
    for (const type of ['touchstart', 'touchmove']) expect(touch(on, type)).toBe(true);
  const row = x.el.querySelector<HTMLElement>('[data-key]')!;
  expect(touch(row, 'touchstart')).toBe(false);
  x.rail.dispose();
  expect(touch(x.track, 'touchstart')).toBe(false);
});

it('holds a grip grabbed by its touch target where it stands, then follows the finger', () => {
  const x = setup();
  const grip = x.track.querySelector<HTMLElement>('.time-grip')!;
  const target = grip.querySelector<HTMLElement>('.time-grip-target')!;
  Object.defineProperty(grip, 'offsetHeight', { value: 32 });
  // The grip is drawn centred on its `top` (the rail's top is 0 here).
  grip.getBoundingClientRect = () => ({ top: Number.parseFloat(grip.style.top) - 16 }) as DOMRect;
  const rest = grip.style.top;
  x.pointer(target, 'pointerdown', Number.parseFloat(rest) + 20, 'touch'); // 20px below the grip's centre
  expect.soft(x.set).not.toHaveBeenCalled();
  expect.soft(grip.style.top).toBe(rest);
  x.pointer(x.track, 'pointermove', 210, 'touch'); // the grip moves with the finger, 20px above it
  x.pointer(x.track, 'pointerup', 210, 'touch');
  expect(x.set.mock.lastCall?.[0]).toEqual({ key: 'n2', off: 0 });
});
