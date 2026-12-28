// Tab bar behaviour: the guarded close button, and the row of tabs beside the tile's buttons, which alone
// scrolls sideways (by the wheel too) with a "more tabs this way" fade; the buttons stay where they are (owner,
// 2026-11-22).
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { fitNow, RAIL_PX } from './tab-fit.ts';

const ARM_MS = 2500; // a started close is forgotten after this long without another click
const TAP_MS = 320; // browsers do not expose the system double-tap interval; match the picture viewer
const TAP_PX = 24;

/** × that closes on the n-th click; until then a ring fills around it (`--p` is the filled fraction). Only a press
 * that began on it counts: picking a tab can scroll the bar under the finger, and the click of that tap then lands on
 * the × of the tab just picked (Chrome at 390 px closed the tab it was asked to show). Keys (detail 0) still count. */
export function closeButton(
  need: () => number,
  run: () => void,
  cls = 'x',
  label = (): string => t('tab.close'),
): { el: HTMLElement; draw(): void; reset(): void } {
  let count = 0;
  let pressed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const draw = (): void => {
    const left = need() - count;
    el.classList.toggle('arming', count > 0);
    el.style.setProperty('--p', String(count / need()));
    el.title = count ? t('tab.closeMore', { n: left }) : label();
    el.setAttribute('aria-label', label());
  };
  const reset = (): void => {
    clearTimeout(timer);
    count = 0;
    draw();
  };
  const el: HTMLElement = h(
    'button',
    {
      class: cls,
      title: label(),
      'aria-label': label(),
      onpointerdown: (e) => {
        e.stopPropagation();
        pressed = true;
      },
      onpointercancel: () => void (pressed = false),
      onclick: (e) => {
        const began = pressed;
        pressed = false;
        if ((e as MouseEvent).detail !== 0 && !began) return;
        clearTimeout(timer);
        if (++count >= need()) return (reset(), run());
        timer = setTimeout(reset, ARM_MS);
        draw();
      },
    },
    '×',
  );
  return { el, draw, reset };
}

/** Marks which sides of a row hide more tabs; ui.css fades the tabs out toward those sides. */
function fade(strip: HTMLElement): void {
  const max = strip.scrollWidth - strip.clientWidth;
  strip.classList.toggle('more-l', strip.scrollLeft > 1);
  strip.classList.toggle('more-r', strip.scrollLeft < max - 1);
}

// One observer for the bars of the current layout: a new render drops the old bars (bound: panes on screen).
const sizes = new ResizeObserver((entries) => {
  for (const e of entries) {
    const el = e.target as HTMLElement;
    if (el.classList.contains('pane')) el.classList.toggle('rail', e.contentRect.width < RAIL_PX);
    else fade(el);
  }
});
/** A tile that asked for a column of tabs: full titles from RAIL_PX wide, a rail of marks below (`.pane.rail`, ui.css). */
export const watchVertical = (pane: HTMLElement): void => sizes.observe(pane);
export const forgetStrips = (): void => sizes.disconnect();

/** The trailing space of an open strip, including the tile-focus button when the tabs fit. */
export function isBlankStripPress(e: MouseEvent): boolean {
  const target = e.target;
  if (
    e.button !== 0 ||
    !(target instanceof HTMLElement) ||
    !target.matches('.strip, .strip > :is(.tabrow, .tile-focus)')
  )
    return false;
  const bar = target.closest<HTMLElement>('.strip');
  if (!bar || bar.parentElement?.classList.contains('min')) return false;
  const row = bar.querySelector<HTMLElement>('.tabrow');
  if (!row) return false;
  const vertical = row.getAttribute('aria-orientation') === 'vertical';
  // The focus button keeps a small slot even while tabs overflow.
  if (vertical ? bar.scrollHeight > bar.clientHeight : row.scrollWidth > row.clientWidth)
    return false;
  const end = row.lastElementChild?.getBoundingClientRect();
  if (!end || (vertical ? e.clientY < end.bottom : e.clientX < end.right)) return false;
  const { left, top, right, bottom } = bar.getBoundingClientRect();
  return e.clientX >= left && e.clientX < right && e.clientY >= top && e.clientY < bottom;
}

const distance = (a: MouseEvent, b: MouseEvent): number =>
  Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

const plainBlankPress = (e: MouseEvent): boolean =>
  !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && isBlankStripPress(e);

function bindBlankStrip(bar: HTMLElement, open: () => void): void {
  let press: PointerEvent | undefined;
  let release: PointerEvent | undefined;
  let tap: PointerEvent | undefined;
  let mouseClicks = 0;
  const clear = (): void => {
    press = release = tap = undefined;
    mouseClicks = 0;
  };
  bar.addEventListener(
    'pointerdown',
    (e) => {
      release = undefined;
      if (!e.isPrimary || !plainBlankPress(e)) return clear();
      if (e.pointerType === 'touch') mouseClicks = 0;
      else tap = undefined;
      press = e;
    },
    true,
  );
  const checkMove = (e: PointerEvent): void => {
    if (press?.pointerId !== e.pointerId) return;
    if (distance(e, press) >= (press.pointerType === 'touch' ? 8 : 5)) clear();
  };
  bar.addEventListener('pointermove', checkMove);
  bar.addEventListener('pointerup', (e) => {
    checkMove(e);
    if (press?.pointerId !== e.pointerId) return;
    if (
      !plainBlankPress(e) ||
      (e.pointerType === 'touch' && e.timeStamp - press.timeStamp > TAP_MS)
    )
      return clear();
    release = e;
    press = undefined;
  });
  bar.addEventListener('pointercancel', clear);
  bar.addEventListener('contextmenu', clear);
  bar.addEventListener('pointerleave', (e) => {
    if (e.pointerType !== 'touch' && press?.pointerId === e.pointerId) clear();
  });
  // The blank area includes a focusable button for keyboard users.
  bar.addEventListener('mousedown', (e) => {
    if (isBlankStripPress(e)) e.preventDefault();
  });
  bar.addEventListener('click', (e) => {
    const at = release;
    release = undefined;
    if (!at || !e.isTrusted || e.detail === 0 || !plainBlankPress(e)) return clear();
    if (at.pointerType !== 'touch') {
      mouseClicks = e.detail === 1 ? 1 : mouseClicks + 1;
      return;
    }
    if (tap && at.timeStamp - tap.timeStamp <= TAP_MS && distance(at, tap) <= TAP_PX) {
      clear();
      open();
    } else tap = at;
  });
  // iOS can send a double tap as dblclick alone, without the second click; the tap it follows is still recorded.
  bar.addEventListener('dblclick', (e) => {
    const touched = tap && release?.pointerType === 'touch' && distance(release, tap) <= TAP_PX;
    const valid = (mouseClicks === 2 || touched) && e.isTrusted && plainBlankPress(e);
    clear();
    if (valid) open();
  });
}

/** A tile's bar: its buttons, which never scroll, and its tabs in a row of their own (`.tabrow`). */
export function strip(
  buttons: HTMLElement[],
  tabs: HTMLElement[],
  vertical: boolean,
  focus: () => void,
  open?: () => void,
): HTMLElement {
  const row = h(
    'div',
    { class: 'tabrow', role: 'tablist', 'aria-orientation': vertical ? 'vertical' : null },
    tabs,
  );
  row.addEventListener('scroll', () => fade(row), { passive: true });
  // A vertical wheel scrolls the row sideways when it holds more tabs than fit.
  row.addEventListener('wheel', (e) => {
    if (!e.deltaY || row.scrollWidth <= row.clientWidth) return;
    e.preventDefault();
    row.scrollLeft += e.deltaY;
  });
  sizes.observe(row);
  const focusTile = h('button', {
    type: 'button',
    class: 'tile-focus',
    'aria-label': t('pane.focus'),
  });
  const bar = h('div', { class: 'strip' }, buttons, row, focusTile);
  if (open) bindBlankStrip(bar, open);
  focusTile.addEventListener('click', (e) => {
    if (!open || e.detail === 0 || !isBlankStripPress(e)) focus();
  });
  return bar;
}

const EDGE = 28; // the fade: a tab under it is not really in view
const SCROLL_EDGE_PX = 24;
const SCROLL_PX_PER_MS = 1.6;

/** The column scrolls in the strip itself; the horizontal strip scrolls only its tab row. */
export function tabScrollPort(pane: HTMLElement): HTMLElement | null {
  return pane.querySelector(pane.classList.contains('vtabs') ? '.strip' : '.tabrow');
}

/** Scrolls the source strip while the pointer is held just inside an overflow edge. */
export function scrollAtEdge(
  port: HTMLElement,
  bounds: DOMRect,
  point: number,
  column: boolean,
  elapsed: number,
): boolean {
  const low = column ? bounds.top : bounds.left;
  const high = column ? bounds.bottom : bounds.right;
  const edge = Math.min(SCROLL_EDGE_PX, (high - low) / 2);
  if (point < low || point >= high) return false;
  const dir = point < low + edge ? -1 : point >= high - edge ? 1 : 0;
  const at = column ? port.scrollTop : port.scrollLeft;
  const max = column ? port.scrollHeight - port.clientHeight : port.scrollWidth - port.clientWidth;
  if (!dir || (dir < 0 ? at <= 0 : at >= max - 0.5)) return false;
  if (!elapsed) return true;
  const delta = dir * elapsed * SCROLL_PX_PER_MS;
  port.scrollBy(column ? { top: delta } : { left: delta });
  return (column ? port.scrollTop : port.scrollLeft) !== at;
}

/** Scrolls the bar until the tab in front is in view. */
function reveal(bar: HTMLElement, tab: HTMLElement, column: boolean): void {
  const b = bar.getBoundingClientRect();
  const r = tab.getBoundingClientRect();
  // The bar is drawn at the interface scale; the tab gives it even when the row has no width left.
  const zoom = r.width / tab.offsetWidth || 1;
  if (column) {
    bar.scrollTop += (r.top < b.top ? r.top - b.top : Math.max(0, r.bottom - b.bottom)) / zoom;
    return;
  }
  // A row with no room for the fades beside the tab gives them up; narrower than the tab, it shows its start.
  const edge = Math.min(EDGE, Math.max(0, (b.width - r.width) / 2));
  const shift =
    r.left < b.left + edge || r.width > b.width - 2 * edge
      ? r.left - (b.left + edge)
      : Math.max(0, r.right - (b.right - edge));
  bar.scrollLeft += shift / zoom;
}

/** A new render makes new bars. Call before it with the old tiles; the result, called with the new ones, puts each
 * bar back where it was scrolled and then brings the tab in front into view. */
export function keepStrips(old: ReadonlyMap<string, HTMLElement>) {
  const scroll = new Map<string, { left: number; top: number }>(); // bound: panes on screen
  for (const [id, el] of old) {
    const port = tabScrollPort(el);
    if (port) scroll.set(id, { left: port.scrollLeft, top: port.scrollTop });
  }
  return (next: ReadonlyMap<string, HTMLElement>): void => {
    for (const [id, el] of next) {
      fitNow(el); // marks change the tabs' widths: decide before scrolling, not a frame later
      const bar = tabScrollPort(el);
      const tab = bar?.querySelector<HTMLElement>('.tab.active');
      if (!bar || !tab) continue;
      bar.scrollLeft = scroll.get(id)?.left ?? 0;
      bar.scrollTop = scroll.get(id)?.top ?? 0;
      const column = el.classList.contains('vtabs');
      // Twice: the drawn scale comes from a whole-pixel width, a few px out after a long scroll on the narrow rail.
      reveal(bar, tab, column);
      reveal(bar, tab, column);
      if (!column) fade(bar);
    }
  };
}
