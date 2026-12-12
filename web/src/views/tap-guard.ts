// A press that lands just after the rows moved under it (a reaction arrived, a note came in at the top, a row grew)
// was aimed at whatever was there before. For a moment after such a move, a press on a row or a control that moved,
// or that came in as others moved, does nothing, unless the pointer was on it before the move too; what stayed put
// works. A finger gets 400ms (owner, 2026-11-26: about 0.4s). A mouse or pen gets 250ms (owner, 2026-12-12, Post
// 234032: about 0.25s) while its cursor rests where it was when the rows moved: a row pushed under a resting cursor
// takes the press as surely as under a finger, and a cursor that travelled since was aimed at the new places.
// A move within OWN_MS of the reader's own press or key in the list is theirs (a warning opened, a reply form, a
// reaction's chips) and takes nobody's aim.
// The cursor is followed over the whole page, not only over the list: rows that moved while it was over another tile,
// a picker or the bar moved under nobody's aim, even when it comes back to the very spot it left.
// What is on screen is noted whenever the list is still, and compared each time a row changes size. The reader's own
// scrolling is not a move: it is never compared, only noted again once it stops.

const TOUCH_SHIFT_MS = 400;
const POINTER_SHIFT_MS = 250;
const OWN_MS = 500;
const REST_PX = 6; // a cursor this close to where it was when the rows moved has not been aimed again
const MOVED_PX = 3; // less than this is a rounding, not a move
const STILL_MS = 120; // no scroll for this long: the list is still
const PRESS = 'a, button, [role="button"], .mbox';

export function guardTaps(el: HTMLElement, list: HTMLElement): () => void {
  /** Where each row and control on screen was, by node. Bound: the nodes on screen. */
  let tops = new WeakMap<Element, number>();
  let noted = false; // `tops` matches the screen as last seen still
  let notedAt = 0; // the scroll then
  let notedWidth = 0;
  /** What the last move moved, with where its top was before (NaN: it came in then). */
  let moved = new WeakMap<Element, number>();
  let movedAt = -Infinity;
  let ownAt = -Infinity; // the reader's last press or key in the list
  let cursor: { x: number; y: number } | undefined; // where a mouse or pen last was on the page
  let cursorAtMove: typeof cursor;
  let swallow = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** The rows on screen (rows are in order, so the first is found by halving), each with its controls. */
  const onScreen = (view: DOMRect, visit: (node: Element, top: number) => void): void => {
    const kids = list.children;
    let lo = 0;
    let hi = kids.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((kids[mid] as Element).getBoundingClientRect().bottom > view.top) hi = mid;
      else lo = mid + 1;
    }
    for (let i = lo; i < kids.length; i++) {
      const row = kids[i] as Element;
      const top = row.getBoundingClientRect().top;
      if (top >= view.bottom) break;
      // A composer can resize as the reader edits it, including the reply form inside a thread.
      if (!row.matches('.note, .notif')) continue;
      visit(row, top - view.top);
      for (const c of row.querySelectorAll(PRESS))
        visit(c, c.getBoundingClientRect().top - view.top);
    }
  };
  const note = (view = el.getBoundingClientRect()): void => {
    const next = new WeakMap<Element, number>();
    onScreen(view, (node, top) => next.set(node, top));
    tops = next;
    noted = true;
    notedAt = el.scrollTop;
    notedWidth = view.width;
    movedAt = -Infinity;
  };
  const compare = (): void => {
    const view = el.getBoundingClientRect();
    // A divider or viewport resize reflows the whole feed. Start from its new geometry.
    if (!noted || view.width !== notedWidth) return note(view);
    // The scroll moved since the last look: either the keeper wrote it to hold the rows in place, or a scroll whose
    // event has not come yet moved every row. Neither is a row moving under the pointer; take the new places as is.
    if (el.scrollTop !== notedAt) {
      const since = movedAt;
      note(view);
      movedAt = since;
      return;
    }
    const next = new WeakMap<Element, number>();
    const shifted = new WeakMap<Element, number>();
    let any = false;
    onScreen(view, (node, top) => {
      next.set(node, top);
      const was = tops.get(node);
      // New nodes count only beside nodes that moved: rows coming into an empty list took nobody's place.
      if (was === undefined) shifted.set(node, Number.NaN);
      else if (Math.abs(was - top) >= MOVED_PX) (any = true), shifted.set(node, was);
    });
    tops = next;
    notedAt = el.scrollTop;
    if (any && performance.now() - ownAt > OWN_MS)
      (moved = shifted), (movedAt = performance.now()), (cursorAtMove = over(view));
  };
  const scrolled = (): void => {
    if (el.scrollTop === notedAt) return; // a write that kept everything where it was
    noted = false;
    movedAt = -Infinity; // Scrolling makes the previous screen positions irrelevant to the next press.
    clearTimeout(timer);
    timer = setTimeout(note, STILL_MS);
  };
  const own = (): void => void (ownAt = performance.now());
  /** The cursor, if it is over this list's tile. */
  const over = (view: DOMRect): typeof cursor =>
    cursor &&
    cursor.x >= view.left &&
    cursor.x < view.right &&
    cursor.y >= view.top &&
    cursor.y < view.bottom
      ? cursor
      : undefined;
  const hover = (e: PointerEvent): void =>
    void (e.pointerType !== 'touch' && (cursor = { x: e.clientX, y: e.clientY }));
  const press = (e: PointerEvent): void => {
    swallow = false;
    if (!e.isPrimary) return;
    own();
    const touch = e.pointerType === 'touch';
    if (performance.now() - movedAt > (touch ? TOUCH_SHIFT_MS : POINTER_SHIFT_MS)) return;
    if (
      !touch &&
      (!cursorAtMove ||
        Math.hypot(e.clientX - cursorAtMove.x, e.clientY - cursorAtMove.y) > REST_PX)
    )
      return;
    const at = e.target as Element;
    const aimed = at.closest?.(PRESS) ?? at.closest?.('.list > *');
    const was = aimed && list.contains(aimed) ? moved.get(aimed) : undefined;
    if (was === undefined) return;
    // A small move can leave the same row or control under the pointer: then it was aimed at it all along.
    const view = el.getBoundingClientRect();
    const y = e.clientY - view.top;
    swallow = !(y >= was && y < was + (aimed as Element).getBoundingClientRect().height);
  };
  const click = (e: MouseEvent): void => {
    if (!swallow) return;
    swallow = false;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  // After the keeper's own observer (made first), so rows are already back in their place.
  const watch = new ResizeObserver(compare);
  watch.observe(list);
  el.addEventListener('scroll', scrolled, { passive: true });
  el.addEventListener('pointerdown', press, true);
  el.addEventListener('click', click, true);
  el.addEventListener('keydown', own, true);
  document.addEventListener('pointermove', hover, { capture: true, passive: true });
  return () => {
    clearTimeout(timer);
    watch.disconnect();
    el.removeEventListener('scroll', scrolled);
    el.removeEventListener('pointerdown', press, true);
    el.removeEventListener('click', click, true);
    el.removeEventListener('keydown', own, true);
    document.removeEventListener('pointermove', hover, true);
  };
}
