// A picker press that lands just after a background refresh redrew the grid (a set arrived, Frequently used first came
// in) was aimed at what was there before. As in the feed (tap-guard.ts; owner, 2026-11-26 and Post 234032), for 400ms
// after such a redraw for a finger, or 250ms for a mouse or pen whose cursor rests where it was, a press on a cell
// that now shows something other than what that spot showed does nothing; what stayed in place takes the press.
// A press during a refresh holds the redraw until it ends (emoji-press.ts), and Frequently used keeps its order while
// the picker is open (`steady`), so this only meets cells the redraw moved in before the press. The reader's own
// redraws (typing a search, a category) and the reader's scrolling after the redraw are aimed and never compared.
import { POINTER_SHIFT_MS, REST_PX, TOUCH_SHIFT_MS } from './tap-guard.ts';

type Spot = { readonly rect: DOMRect; readonly what: string };

/** What a cell picks: the same emoji drawn in another section at that spot is the same pick. */
const whatOf = (c: Element): string =>
  `${(c as HTMLElement).dataset.emojiUrl ?? ''} ${c.getAttribute('aria-label') ?? ''}`;

export function guardPickerAim(grid: HTMLElement) {
  /** The cells on screen before the last background redraw. Bound: one screenful of cells. */
  let before: readonly Spot[] = [];
  let drewAt = -Infinity;
  let scrollAfter = 0;
  let cursor: { x: number; y: number } | undefined;
  let cursorAtDraw: typeof cursor;
  let swallow = false;
  const listeners = new AbortController();
  const { signal } = listeners;

  const onScreen = (): Spot[] => {
    const view = grid.getBoundingClientRect();
    const out: Spot[] = [];
    for (const g of grid.querySelectorAll('.egroup')) {
      const box = g.getBoundingClientRect();
      if (box.bottom <= view.top || box.top >= view.bottom) continue;
      for (const c of g.querySelectorAll('.ecell')) {
        const rect = c.getBoundingClientRect();
        if (rect.bottom > view.top && rect.top < view.bottom) out.push({ rect, what: whatOf(c) });
      }
    }
    return out;
  };

  document.addEventListener(
    'pointermove',
    (e) => void (e.pointerType !== 'touch' && (cursor = { x: e.clientX, y: e.clientY })),
    { capture: true, passive: true, signal },
  );
  grid.addEventListener(
    'pointerdown',
    (e) => {
      swallow = false;
      if (!e.isPrimary || grid.scrollTop !== scrollAfter) return;
      const touch = e.pointerType === 'touch';
      if (performance.now() - drewAt > (touch ? TOUCH_SHIFT_MS : POINTER_SHIFT_MS)) return;
      if (
        !touch &&
        (!cursorAtDraw ||
          Math.hypot(e.clientX - cursorAtDraw.x, e.clientY - cursorAtDraw.y) > REST_PX)
      )
        return;
      const now = (e.target as Element | null)?.closest?.('.ecell');
      if (!now) return;
      const was = before.find(
        ({ rect }) =>
          e.clientX >= rect.left &&
          e.clientX < rect.right &&
          e.clientY >= rect.top &&
          e.clientY < rect.bottom,
      );
      // Nothing there before (a heading, a gap) or something else: the redraw put this cell under the pointer.
      swallow = was?.what !== whatOf(now);
    },
    { capture: true, signal },
  );
  grid.addEventListener(
    'click',
    (e) => {
      const drop = swallow && e.detail > 0;
      swallow = false;
      if (!drop) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    { capture: true, signal },
  );

  return {
    /** Runs a redraw the reader did not ask for, noting what was under each spot before it. */
    redraw(draw: () => void): void {
      const spots = onScreen();
      draw();
      before = spots;
      drewAt = performance.now();
      scrollAfter = grid.scrollTop;
      cursorAtDraw = cursor;
    },
    stop(): void {
      listeners.abort();
      before = [];
    },
  };
}
