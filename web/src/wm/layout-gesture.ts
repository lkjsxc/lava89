// One pointer owns the preview. Tab drops can resolve against a redraw, but a divider
// needs its starting cells to remain in place until the pointer releases them.
// Relay reads can finish on the wire while the workspace waits to reconcile their records.

// A release this close to the last point a frame showed keeps what that frame showed: the pointer can jitter a
// few pixels back across the boundary just crossed (the source tile, a divider). A tab drop that frame showed
// as changing nothing yields to the release point, which can have crossed into a target in the release frame.
// A farther release point is a real move and decides, unless it lands on no tile at all (the bar, a divider,
// past the window's edge): a quick flick at an edge carries on past the drop it showed, and nothing on screen
// said the drop was off. Its last frame decides then; one that showed no drop still drops nothing.
export const SLIP_PX = 12;

/** Marks each painted change; a release then asks for the value its last frame showed, if it only slipped. */
export function createShown<T>(now: () => { value: T; x: number; y: number } | undefined) {
  let frame = 0;
  let shown: ReturnType<typeof now>;
  return {
    mark(): void {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        shown = now() ?? shown;
      });
    },
    /** A redraw shows the same spot in new tiles; the next frame shows that, not a new choice. */
    refresh(): void {
      if (shown) shown = now() ?? shown;
    },
    at: (x: number, y: number): { value: T } | undefined =>
      shown && Math.hypot(x - shown.x, y - shown.y) <= SLIP_PX ? shown : undefined,
    /** What the last painted frame showed, however far the pointer went since. */
    last: (): T | undefined => shown?.value,
    stop: (): void => cancelAnimationFrame(frame),
  };
}

export function createLayoutGesture() {
  let held: { beforeApply?: Promise<void>; cancel(): void } | undefined;
  return {
    beforeApply: () => held?.beforeApply,
    cancel: () => held?.cancel(),
    begin(kind: 'resize' | 'tab', cancel: () => void) {
      if (held) return;
      let finish: (() => void) | undefined;
      const beforeApply =
        kind === 'resize'
          ? new Promise<void>((done) => {
              finish = done;
            })
          : undefined;
      const owner = { beforeApply, cancel };
      held = owner;
      return () => {
        if (held === owner) held = undefined;
        finish?.();
      };
    },
  };
}
export type LayoutGesture = ReturnType<typeof createLayoutGesture>;

/** Acts on a release. A touch that acts there (a tile menu's New tab) still gets its click from the browser, sent to
 * whatever lies under the finger by then: a card of the New tab page it just opened, under a menu that rose from tabs
 * below. That one click is swallowed; a new press, or a moment passing, ends the watch. */
export function actOnRelease(e: PointerEvent, act: () => void): void {
  if (e.pointerType === 'touch') swallowTapClick();
  act();
}

function swallowTapClick(): void {
  const done = (): void => {
    clearTimeout(timer);
    window.removeEventListener('click', stop, true);
    window.removeEventListener('pointerdown', done, true);
  };
  const stop = (e: Event): void => {
    e.preventDefault();
    e.stopImmediatePropagation();
    done();
  };
  const timer = setTimeout(done, 600);
  window.addEventListener('click', stop, true);
  window.addEventListener('pointerdown', done, true);
}
