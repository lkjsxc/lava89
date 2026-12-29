// How new rows enter a list whose reader is at its top. While the list is in use there (a cursor moving over it, a
// finger down, a pop-up open, words being typed or selected, sound playing) nothing moves: arrivals wait above, the
// pill counts them, and the list glides up to them once the reader has let go. Otherwise they slide in from above, so
// the eye can follow the row it was on. Farther down the list the reading place rules (feed-place.ts).
import { popoverOpen } from '../wm/menus.ts';
import type { Keeper, Place } from './feed-place.ts';

/** After the last move, press or key in the list it is still in use for this long. */
export const USE_MS = 3000;
const CHECK_MS = 500;
const SLIDE_MS = 220;
const TOP_PX = 8; // as in feed-place.ts
const FIELD = 'input, textarea, select, [contenteditable="true"]';

export function createFlow(o: {
  readonly el: HTMLElement;
  readonly list: HTMLElement;
  readonly keeper: () => Keeper;
  /** This list follows its head, is on screen and no row is held by the keyboard. */
  readonly follows: () => boolean;
  readonly toTop: () => void;
}) {
  const { el, list } = o;
  let usedAt = -Infinity;
  let touching = false;
  let slide: Animation | undefined;
  /** The rows on screen before a draw, waiting for the list's new layout. */
  let before: { node: Element; top: number }[] = [];
  /** Where this file, not the reader, left the list: the reading place, and the first row below the top edge. */
  let held: readonly (Place | undefined)[] = [];
  let timer: ReturnType<typeof setInterval> | undefined;

  const using = (): boolean => {
    if (!o.follows()) return false;
    if (touching || popoverOpen() || performance.now() - usedAt < USE_MS) return true;
    const focus = document.activeElement;
    if (focus && list.contains(focus) && (focus.matches(FIELD) || focus.matches(':focus-visible')))
      return true;
    const picked = document.getSelection();
    if (picked && !picked.isCollapsed && list.contains(picked.anchorNode)) return true;
    return [...list.querySelectorAll<HTMLMediaElement>('video, audio')].some(
      (m) => !m.paused && !m.muted,
    );
  };
  const still = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** Rows sit at their real places again: everything that measures them does so between slides. */
  const finish = (): void => (slide?.cancel(), (slide = undefined));
  const enter = (px: number): void => {
    finish();
    const by = Math.min(px, el.clientHeight);
    if (by < 4 || !list.animate || still() || document.visibilityState === 'hidden') return;
    // The list is clipped by as much as it is raised: rows come out from under what stands above it.
    const now = list.animate(
      [
        { translate: `0 ${-by}px`, clipPath: `inset(${by}px 0 0 0)` },
        { translate: '0 0', clipPath: 'inset(0 0 0 0)' },
      ],
      { duration: SLIDE_MS, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
    );
    now.onfinish = () => void (slide === now && (slide = undefined));
    slide = now;
  };
  const rows = (): typeof before => {
    const view = el.getBoundingClientRect();
    const out: typeof before = [];
    for (const node of list.children) {
      const top = node.getBoundingClientRect().top;
      if (top >= view.bottom || out.length > 7) break;
      out.push({ node, top });
    }
    return out;
  };
  const moved = (from: typeof before): number => {
    const kept = from.find((r) => r.node.parentNode === list);
    return kept ? kept.node.getBoundingClientRect().top - kept.top : 0;
  };
  // Made after the keeper's and the tap guard's observers: both have seen the real places when a slide begins.
  const watch = new ResizeObserver(() => {
    const from = before;
    before = [];
    if (from.length && el.scrollTop < TOP_PX) enter(moved(from));
  });
  watch.observe(list);

  const spot = (): typeof held => {
    const edge = el.getBoundingClientRect().top;
    for (const node of list.children as HTMLCollectionOf<HTMLElement>) {
      const off = node.getBoundingClientRect().top - edge;
      const key = node.dataset.key;
      if (key && off >= 0) return [o.keeper().get(), { key, off }];
    }
    return [o.keeper().get()];
  };
  const release = (): void => {
    const now = spot();
    // The reader went somewhere, or went back up: the place is theirs. A row that only grew leaves one of the two.
    const theirs =
      !now[0] ||
      !now.some((at, i) => {
        const was = held[i];
        return at && was && at.key === was.key && Math.abs(at.off - was.off) <= 2;
      });
    if (!theirs) held = now;
    if (!theirs && using()) return;
    if (!theirs && !o.follows()) return;
    clearInterval(timer);
    timer = undefined;
    held = [];
    if (theirs) return;
    const from = rows().filter((r) => r.top >= el.getBoundingClientRect().top);
    o.toTop();
    enter(moved(from));
  };
  const use = (): void => void (usedAt = performance.now());
  const down = (): void => (finish(), use(), void (touching = true));
  const up = (): void => (use(), void (touching = false));
  const hover = (e: PointerEvent): void => void (e.pointerType !== 'touch' && use());
  const press = (): void => (finish(), use());
  const passive = { passive: true } as const;
  el.addEventListener('pointermove', hover, passive);
  el.addEventListener('pointerdown', press, { passive: true, capture: true });
  el.addEventListener('keydown', use, true);
  el.addEventListener('wheel', press, passive);
  el.addEventListener('touchstart', down, passive);
  el.addEventListener('touchend', up, passive);
  el.addEventListener('touchcancel', up, passive);
  return {
    using,
    /** Before a draw; call the result once the reading place is settled. */
    draw(): () => void {
      // A list about to be put back at its saved place (a reload, another tab) starts at 0 too: that is no arrival.
      const top = o.follows() && el.scrollTop < TOP_PX && !o.keeper().get();
      // A name or a picture often redraws the list a frame or two after a post lands. The rows then go on from where
      // the eye has them: from before both draws, or from the middle of the slide.
      if (!top || (using() && !slide)) before = [];
      else if (!before.length) before = rows();
      finish();
      // Heard in this frame even if this draw changes no height.
      if (before.length) watch.unobserve(list), watch.observe(list);
      return () => {
        // Under a finger the keeper shifts the rows and leaves the scroll at 0: its place says that they are held.
        if (!top || !o.keeper().get()) return;
        before = [];
        held = spot();
        timer ??= setInterval(release, CHECK_MS);
      };
    },
    dispose(): void {
      finish();
      clearInterval(timer);
      watch.disconnect();
      el.removeEventListener('pointermove', hover);
      el.removeEventListener('pointerdown', press, true);
      el.removeEventListener('keydown', use, true);
      el.removeEventListener('wheel', press);
      el.removeEventListener('touchstart', down);
      el.removeEventListener('touchend', up);
      el.removeEventListener('touchcancel', up);
    },
  };
}
