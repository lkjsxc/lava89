// A press just after a background redraw moved the picker's cells is aimed at what was there before.
import { afterEach, expect, it, vi } from 'vitest';
import { COMMON } from '../src/shared/emoji-table.ts';
import type { Picked } from '../src/shared/emoji-used.ts';
import { guardPickerAim } from '../src/views/emoji-aim.ts';
import { createGrid } from '../src/views/emoji-grid.ts';
import type { Item } from '../src/views/emoji-preview.ts';
import { emojiSections } from '../src/views/emoji-sections.ts';

const COLS = 8;
const CELL = 36;
const HEAD = 20;

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

/** Lays the grid out as the picker does: groups one under another, a heading, then rows of eight cells. */
function layout(grid: HTMLElement): void {
  const rects = new Map<Element, DOMRect>();
  const measure = (): void => {
    rects.clear();
    rects.set(grid, new DOMRect(0, 0, COLS * CELL, 300));
    let y = 0;
    for (const g of grid.querySelectorAll('.egroup')) {
      const top = y;
      if (g.querySelector('.ehd')) y += HEAD;
      const cells = [...g.querySelectorAll('.ecell')];
      cells.forEach((c, i) =>
        rects.set(c, new DOMRect((i % COLS) * CELL, y + Math.floor(i / COLS) * CELL, CELL, CELL)),
      );
      y += cells.length ? Math.ceil(cells.length / COLS) * CELL : HEAD;
      rects.set(g, new DOMRect(0, top, COLS * CELL, y - top));
    }
  };
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    measure();
    return rects.get(this) ?? new DOMRect();
  });
}

function scene() {
  const chosen: Item[] = [];
  const grid = createGrid({
    choose: (item) => chosen.push(item),
    preview() {},
    section() {},
    leaveTop() {},
    tone: () => 0,
  });
  document.body.append(grid.el);
  layout(grid.el);
  const aim = guardPickerAim(grid.el);
  const sections = (used: readonly Picked[]) => emojiSections([], undefined, used, '');
  grid.draw(sections([]));
  let clock = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  const wait = (ms: number): void => void (clock += ms);
  /** The cell drawn at a point. */
  const at = (x: number, y: number): HTMLElement =>
    [...grid.el.querySelectorAll<HTMLElement>('.ecell')].find((c) => {
      const r = c.getBoundingClientRect();
      return x >= r.left && x < r.right && y >= r.top && y < r.bottom;
    })!;
  const rest = (x: number, y: number): void =>
    void document.dispatchEvent(
      new PointerEvent('pointermove', { pointerType: 'mouse', clientX: x, clientY: y }),
    );
  /** A press at a point, its click sent to what is under it. */
  const tap = (x: number, y: number, pointerType = 'touch'): void => {
    const c = at(x, y);
    c.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        isPrimary: true,
        pointerType,
        clientX: x,
        clientY: y,
      }),
    );
    c.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
  };
  const picked = (): string[] => chosen.map((it) => it.picked.emoji);
  return { grid, aim, sections, at, wait, rest, tap, picked };
}

// The custom tab's note (a heading and a line) then the common emoji; Frequently used arriving puts a heading and a
// row of cells above them, so each common cell moves down under the finger.
const X = 10;
const Y = 2 * HEAD + 10; // the first common cell, before the row came in

it('drops a press on a cell a background redraw moved under the finger, for 0.4s', () => {
  const s = scene();
  try {
    const aimed = s.at(X, Y).getAttribute('aria-label');
    s.aim.redraw(() => s.grid.draw(s.sections([{ emoji: '🔥' }]), true));
    expect(s.at(X, Y).getAttribute('aria-label')).not.toBe(aimed); // the spot shows something else now
    s.wait(100);
    s.tap(X, Y);
    expect(s.picked()).toEqual([]);
    s.wait(400); // long enough to see the new places: a press there is meant
    s.tap(X, Y);
    expect(s.picked()).toHaveLength(1);
  } finally {
    s.aim.stop();
    s.grid.stop();
  }
});

it('lets through a press on what stayed in place, a moved cursor and a key', () => {
  const s = scene();
  try {
    // A redraw with the same things: every spot shows what it showed.
    s.aim.redraw(() => s.grid.draw(s.sections([]), true));
    s.wait(50);
    s.tap(X, Y);
    expect(s.picked()).toEqual([COMMON[0]?.emoji]);
    // A cursor resting on the spot when the row came in takes no press; one moved since was aimed again.
    s.rest(X, Y);
    s.aim.redraw(() => s.grid.draw(s.sections([{ emoji: '🔥' }]), true));
    s.wait(50);
    s.tap(X, Y, 'mouse');
    expect(s.picked()).toHaveLength(1);
    s.rest(X + 20, Y);
    s.tap(X + 20, Y, 'mouse');
    expect(s.picked()).toHaveLength(2);
    s.at(X, Y).dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }),
    );
    expect(s.picked()).toHaveLength(3);
  } finally {
    s.aim.stop();
    s.grid.stop();
  }
});
