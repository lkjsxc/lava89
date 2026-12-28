// How a grab of the layout (a tab, a divider) ends. The button coming up ends it, and what was on screen then stays.
// Losing the capture, the window losing the keyboard, or a mouse "cancel" is not the reader letting go: the button is
// still down and its release is still to come. Each of those used to end the grab, so the release found nothing to
// drop and the change went back although its preview had shown it (owner Post 435328, 2026-12-28; earlier reports
// 155227, 188079, 233956, 244961 and 372363). Only Escape, the page going out of sight, or the browser taking a
// finger's or pen's gesture over gives a grab up.

export type GrabEnd = {
  move(e: PointerEvent): void;
  release(e: PointerEvent): void;
  /** The button came up where the page was not told. What the last frame showed is all the reader saw. */
  missed(): void;
  cancel(): void;
};

/** Follows the pointer of `down` until its grab ends, with one of `on`; the result stops following. */
export function followPointer(down: PointerEvent, el: HTMLElement, on: GrabEnd): () => void {
  const events = new AbortController();
  const stop = (): void => events.abort();
  const mouse = down.pointerType === 'mouse';
  // A finger has no hover. Synthetic presses that never said which button is down cannot say it came up.
  const tellsUp = down.pointerType !== 'touch' && down.buttons !== 0;
  const hold = (): void => {
    try {
      // A redraw can detach a divider; the page itself then keeps the pointer over frames and past its edges.
      (el.isConnected ? el : document.documentElement).setPointerCapture(down.pointerId);
    } catch {
      // The pointer is gone: its release or the next move without a button ends the grab.
    }
  };
  const listen = (type: string, fn: (e: PointerEvent) => void): void =>
    // WebKit can send a touch pointerup to the source even with explicit capture, so all of it is heard here.
    window.addEventListener(
      type,
      (e) => void ((e as PointerEvent).pointerId === down.pointerId && fn(e as PointerEvent)),
      { capture: true, signal: events.signal },
    );
  const end = (finish: () => void): void => {
    stop();
    finish();
  };
  listen('pointermove', (e) => (tellsUp && e.buttons === 0 ? end(on.missed) : on.move(e)));
  listen('pointerup', (e) => end(() => on.release(e)));
  listen('pointercancel', () => (mouse ? hold() : end(on.cancel)));
  listen('lostpointercapture', hold);
  // The same mouse pressing again: its release never came.
  listen('pointerdown', (e) => void (e !== down && end(on.missed)));
  // A browser drag of selected text or a picture would swallow the release.
  window.addEventListener('dragstart', (e) => e.preventDefault(), {
    capture: true,
    signal: events.signal,
  });
  document.addEventListener(
    'visibilitychange',
    () => void (document.visibilityState === 'hidden' && end(on.cancel)),
    { signal: events.signal },
  );
  hold();
  return stop;
}
