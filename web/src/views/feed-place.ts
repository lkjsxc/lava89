// Where the reader is in a list: the first row on screen and how far its top is from the top of the tile. Not a
// scroll offset, which means nothing once rows above change, a tile gets another width or a picture arrives. The
// place is read from the screen whenever the reader scrolls and put back whenever anything else moves the rows.
import { menuRowKey } from '../wm/menus.ts';
import { nearestEdge, type Pin, pinned } from './feed-pin.ts';
import { guardTaps } from './tap-guard.ts';

export type Place = { readonly key: string; readonly off: number };

export type Keeper = {
  /** Undefined: at the very top, where the list follows its head. */
  get(): Place | undefined;
  /** Goes to the place. An explicit rail jump seats it in the native scroller immediately. */
  set(place: Place, immediate?: boolean): void;
  /** Reads the place from the screen (after the reader scrolled). */
  read(): void;
  /** Puts the saved place back on screen. False when its row is not drawn. */
  put(): boolean;
  /** Before rows are redrawn; the result is called after, and keeps whatever is on screen where it was. */
  hold(preferred?: string): () => void;
  /** Forget the old reading anchor; optionally keep the viewport on the retained profile shell. */
  forget(keepScroll?: boolean): void;
  dispose(): void;
};

const TOP_PX = 8; // closer to the top than this is "at the top"
const SAVE_MS = 300;
/** A scroll this recent, or a finger on the list, means the reader is moving it (a fling coasts on its own). */
const MOVING_MS = 150;

export function createKeeper(o: {
  /** The scroller and, inside it, the element whose children are the rows (`data-key` on each). */
  readonly el: HTMLElement;
  readonly list: HTMLElement;
  /** Move the adjoining feed content together when an anchor needs visual compensation. */
  readonly translate?: (px: number) => void;
  /** Space to hold a selected note when the list would otherwise be too short to scroll. */
  readonly stretch?: HTMLElement;
  readonly saved: Place | undefined;
  /** Before reader interaction a thread may hold a specific focus, even at scrollTop zero. */
  readonly fixed?: () => Place | undefined;
  /** On screen right now: a hidden tab has nothing to read and nothing to put. */
  readonly active: () => boolean;
  /** In use at the top: arrivals wait above instead of moving the rows (feed-flow.ts). */
  readonly using?: () => boolean;
  readonly node: (key: string) => HTMLElement | undefined;
  /** Rows that are not content (day dividers) are never the anchor. */
  readonly anchors: (key: string) => boolean;
  readonly save: (place: Place | undefined) => void;
}): Keeper & {
  /** Accept the native position without a scroll write, discarding any transient content shift. */
  head(): void;
} {
  const { el, list } = o;
  // The keyboard owns this temporary scroll position until it restores the reader's position.
  const active = (): boolean => o.active() && !el.hasAttribute('data-ios-keyboard-scrollport');
  let place = o.saved;
  let pin: Pin | undefined; // what the screen holds (feed-pin.ts); the place stays the first row on screen
  let pinWidth = 0; // at another width every row wraps anew: the pin says nothing then, and the place rules
  let timer: ReturnType<typeof setTimeout> | undefined;
  let dirty = false;
  let fraction = 0;
  // Any write to scrollTop stops a fling's momentum on a phone. While the reader moves the list, the place read at
  // `readAt` is behind the screen by however far it has scrolled since: a put allows for that, and when rows above
  // really changed height it shifts the content instead of writing; the shift goes
  // into the scroll once the list comes to rest (`rest`).
  let readAt = el.scrollTop;
  let coasting = false; // a move made while the reader moves the list
  let touching = false;
  let scrolledAt = -Infinity;
  const moving = (): boolean => touching || performance.now() - scrolledAt < MOVING_MS;
  const touched = (on: boolean) => (): void => {
    touching = on;
    scrolledAt = performance.now();
  };
  const onTouch = touched(true);
  const lift = touched(false);
  const onLift = (): void => (lift(), shifted());
  let resting: ReturnType<typeof setTimeout> | undefined;
  const later = (): void => void (resting ??= setTimeout(rest, MOVING_MS));
  const shifted = (): void => void (Math.abs(fraction) >= 1 && later());
  const onScroll = (): void => ((scrolledAt = performance.now()), shifted());
  el.addEventListener('touchstart', onTouch, { passive: true });
  el.addEventListener('touchend', onLift, { passive: true });
  el.addEventListener('touchcancel', onLift, { passive: true });
  el.addEventListener('scroll', onScroll, { passive: true });
  const shift = (next: number): void => {
    if (next === fraction) return;
    fraction = next;
    if (o.translate) o.translate(next);
    else list.style.translate = next ? `0 ${next}px` : '';
  };
  const flush = (): void => {
    clearTimeout(timer);
    timer = undefined;
    if (dirty) (dirty = false), o.save(place);
  };
  const set = (next: Place | undefined, held?: Pin): void => {
    pin = held;
    pinWidth = el.clientWidth;
    if (next?.key === place?.key && next?.off === place?.off) return;
    place = next;
    dirty = true;
    timer ??= setTimeout(flush, SAVE_MS);
  };
  /** Rows from the top of the viewport, including all visible candidates when holding a redraw. */
  const onScreen = (
    n: number,
    holding = false,
  ): { key: string; top: number; covered: boolean }[] => {
    const { top, bottom } = el.getBoundingClientRect();
    const kids = list.children;
    let lo = 0;
    let hi = kids.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((kids[mid] as Element).getBoundingClientRect().bottom > top + 1) hi = mid;
      else lo = mid + 1;
    }
    const out: ReturnType<typeof onScreen> = [];
    for (let i = lo; i < kids.length; i++) {
      const child = kids[i] as HTMLElement;
      const row = child.getBoundingClientRect();
      if (out.length >= n && (!holding || row.top >= bottom)) break;
      const key = child.dataset.key;
      if (key && o.anchors(key))
        out.push({
          key,
          top: row.top - top,
          covered: child.classList.contains('hid'),
        });
    }
    return out;
  };
  // The size the rows had when the place was last read or put. A scroll event that comes after they changed (the
  // tab landed in a tile of another width, the list got shorter and the browser clamped the scroll) is not the
  // reader's doing: reading it would overwrite the place with wherever the rows fell.
  let size = '';
  const sized = (): string => `${el.clientWidth}:${list.offsetHeight}`;
  /** At the very top as the reader sees it: a shift still waiting for rest is not the top. */
  const top = (): boolean => el.scrollTop < TOP_PX && Math.abs(fraction) < 1;
  const edge = (rows: readonly { key: string; top: number }[]): Pin | undefined =>
    nearestEdge(rows[0], rows[1], o.node, el.getBoundingClientRect().top, el.clientHeight);
  const take = (): void => {
    if (top()) shift(0);
    const rows = top() ? [] : onScreen(2);
    const first = rows[0];
    set(first && { key: first.key, off: first.top }, edge(rows));
    size = sized();
    readAt = el.scrollTop;
  };
  /** The edge to hold from now on, read from the screen; the place stays as it is. */
  const repin = (): true => ((pin = edge(onScreen(2))), (pinWidth = el.clientWidth), true);
  const read = (): void => {
    if (!active()) return;
    if (o.fixed?.()) {
      put(true);
      return;
    }
    if (place && size !== sized() && put()) return;
    take();
  };
  const moveTo = (key: string, off: number, selected = false, slot?: string): boolean => {
    const node = pinned({ key, off, slot }, o.node);
    if (!node?.isConnected) return false;
    const rect = node.getBoundingClientRect(); // a slot is held by its bottom (feed-pin.ts)
    const delta =
      (slot === undefined ? rect.top : rect.bottom) -
      el.getBoundingClientRect().top -
      off -
      fraction;
    const tail = selected ? o.stretch : undefined;
    if (tail && el.scrollTop + delta > el.scrollHeight - el.clientHeight) {
      const bottom = tail.getBoundingClientRect().bottom - el.getBoundingClientRect().top;
      const deficit = Math.ceil(el.clientHeight + delta - bottom);
      tail.style.height = `${tail.offsetHeight + Math.max(0, deficit)}px`;
    }
    const before = el.scrollTop;
    // In motion the whole move is a shift of the content, so the scroll keeps going.
    size = sized();
    if (coasting) {
      readAt = before;
      shift(-delta), shifted();
    } else {
      if (Math.abs(delta) >= 0.5) el.scrollTop = before + delta;
      // Scroll positions can round to a device pixel even when row heights are fractional.
      readAt = el.scrollTop;
      const remainder = delta - (readAt - before);
      shift(Math.abs(remainder) < 1 ? -remainder : 0);
    }
    return true;
  };
  const put = (immediate = false): boolean => {
    if (!active()) return true;
    const fixed = o.fixed?.();
    if (fixed) {
      set(fixed);
      return moveTo(fixed.key, fixed.off);
    }
    const resized = pin !== undefined && pinWidth !== el.clientWidth;
    const at: Pin | undefined = !resized && pin && pinned(pin, o.node) ? pin : place;
    if (at && !immediate && moving()) {
      coasting = true;
      const kept = moveTo(at.key, at.off - (el.scrollTop - readAt), false, at.slot);
      coasting = false;
      if (kept) take(); // the place is where the reader has got to
      return kept;
    }
    if (at) return moveTo(at.key, at.off, false, at.slot) && (!resized || repin());
    if (top()) shift(0);
    if (top() && el.scrollTop > 0 && !moving()) el.scrollTop = 0;
    return true;
  };
  /** The list has come to rest: a shift that kept the rows in place while it moved goes into the scroll. */
  function rest(): void {
    resting = undefined;
    if (Math.abs(fraction) < 1 || !active()) return;
    if (o.fixed?.()) {
      put(true);
      return;
    }
    if (moving()) return later();
    const first = onScreen(1)[0];
    if (!first || !moveTo(first.key, first.top)) shift(0);
    take();
  }
  // A picture that loads, a font that arrives, a note that unfolds, a tile that gets another width: all change the
  // height of rows, and all are seen here before the frame is painted.
  const watch = new ResizeObserver(() => void put());
  watch.observe(list);
  watch.observe(el);
  const offTaps = guardTaps(el, list); // a press just after rows moved under it
  const leaving = (): void => void (document.visibilityState === 'hidden' && flush());
  document.addEventListener('visibilitychange', leaving);
  window.addEventListener('pagehide', flush);

  return {
    get: () => place,
    set: (next, immediate) => (set(next), void put(immediate)),
    read,
    put,
    hold(preferredKey) {
      const preferred = preferredKey ?? menuRowKey(el);
      if (!active() || o.fixed?.()) return () => undefined;
      // Several rows, because the first may be the one that goes away.
      const held: (ReturnType<typeof onScreen>[number] & { slot?: string })[] =
        place || !top() || o.using?.() ? onScreen(6, true) : [];
      const near = edge(held);
      const hid = held.find((r) => r.key === near?.key)?.covered ?? false;
      if (near) held.unshift({ ...near, top: near.off, covered: hid });
      const node = preferred && o.node(preferred);
      if (node) {
        const row = node.getBoundingClientRect();
        const view = el.getBoundingClientRect();
        if (row.bottom > view.top && row.top < view.bottom)
          held.unshift({
            key: preferred,
            top: row.top - view.top,
            covered: node.classList.contains('hid'),
          });
      }
      return () => {
        coasting = moving();
        // A note just covered by a mute has lost its body. Keep the next surviving anchor.
        const kept = held.some(
          (r) =>
            (r.covered || !o.node(r.key)?.classList.contains('hid')) &&
            moveTo(r.key, r.top, r.key === preferredKey, r.slot),
        );
        coasting = false;
        if (kept) read();
        else put();
      };
    },
    head() {
      clearTimeout(resting);
      resting = undefined;
      shift(0);
      take();
    },
    forget(keepScroll = false) {
      set(undefined);
      shift(0);
      if (o.stretch) o.stretch.style.height = '';
      if (!keepScroll) el.scrollTop = 0;
    },
    dispose() {
      clearTimeout(resting);
      watch.disconnect();
      offTaps();
      el.removeEventListener('touchstart', onTouch);
      el.removeEventListener('touchend', onLift);
      el.removeEventListener('touchcancel', onLift);
      el.removeEventListener('scroll', onScroll);
      document.removeEventListener('visibilitychange', leaving);
      window.removeEventListener('pagehide', flush);
      flush();
    },
  };
}
