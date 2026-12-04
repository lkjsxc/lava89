// Tab bar behaviour: the guarded close button, and the row of tabs beside the tile's buttons, which alone
// scrolls sideways (by the wheel too) with a "more tabs this way" fade; the buttons stay where they are (owner,
// 2026-11-22).
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';

const ARM_MS = 2500; // a started close is forgotten after this long without another click

/** × that closes on the n-th click; until then a ring fills around it (`--p` is the filled fraction). */
export function closeButton(need: () => number, run: () => void): HTMLElement {
  let count = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const show = (): void => {
    const left = need() - count;
    el.classList.toggle('arming', count > 0);
    el.style.setProperty('--p', String(count / need()));
    el.title = count ? t('tab.closeMore', { n: left }) : t('tab.close');
  };
  const el: HTMLElement = h(
    'button',
    {
      class: 'x',
      title: t('tab.close'),
      'aria-label': t('tab.close'),
      onpointerdown: (e) => e.stopPropagation(),
      onclick: () => {
        clearTimeout(timer);
        if (++count >= need()) return run();
        timer = setTimeout(() => ((count = 0), show()), ARM_MS);
        show();
      },
    },
    '×',
  );
  return el;
}

/** Marks which sides of a row hide more tabs; ui.css fades the tabs out toward those sides. */
function fade(strip: HTMLElement): void {
  const max = strip.scrollWidth - strip.clientWidth;
  strip.classList.toggle('more-l', strip.scrollLeft > 1);
  strip.classList.toggle('more-r', strip.scrollLeft < max - 1);
}

// One observer for the bars of the current layout: a new render drops the old bars (bound: panes on screen).
export const RAIL_PX = 520; // a vertical tile narrower than this shows its column as a 44px rail of tab marks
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

/** A tile's bar: its buttons, which never scroll, then its tabs in a row of their own (`.tabrow`). */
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
  const port = vertical ? bar : row;
  const last = tabs.at(-1);
  let press: PointerEvent | undefined;
  const trailing = (e: MouseEvent): boolean => {
    if (
      e.button !== 0 ||
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      e.shiftKey ||
      (e.target !== bar && e.target !== row && e.target !== focusTile)
    )
      return false;
    // The focus button keeps a small slot even while tabs overflow.
    if (vertical ? port.scrollHeight > port.clientHeight : port.scrollWidth > port.clientWidth)
      return false;
    const end = last?.getBoundingClientRect();
    return Boolean(end && (vertical ? e.clientY >= end.bottom : e.clientX >= end.right));
  };
  if (open) {
    bar.addEventListener('pointerdown', (e) => {
      if (e.isPrimary) press = trailing(e) ? e : undefined;
    });
    const checkMove = (e: PointerEvent): void => {
      if (press?.pointerId !== e.pointerId) return;
      const slop = press.pointerType === 'touch' ? 8 : 5;
      if (Math.hypot(e.clientX - press.clientX, e.clientY - press.clientY) >= slop)
        press = undefined;
    };
    bar.addEventListener('pointermove', checkMove);
    bar.addEventListener('pointerup', checkMove);
    bar.addEventListener('pointercancel', (e) => {
      if (press?.pointerId === e.pointerId) press = undefined;
    });
    bar.addEventListener('contextmenu', () => {
      press = undefined;
    });
    bar.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'touch' && press?.pointerId === e.pointerId) press = undefined;
    });
  }
  bar.addEventListener('click', (e) => {
    const startedBlank = press !== undefined;
    press = undefined;
    if (open && startedBlank && e.isTrusted && e.detail > 0 && trailing(e)) open();
    else if (e.target === focusTile) focus();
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
      const bar = tabScrollPort(el);
      const tab = bar?.querySelector<HTMLElement>('.tab.active');
      if (!bar || !tab) continue;
      bar.scrollLeft = scroll.get(id)?.left ?? 0;
      bar.scrollTop = scroll.get(id)?.top ?? 0;
      const b = bar.getBoundingClientRect();
      const r = tab.getBoundingClientRect();
      // The bar is drawn at the interface scale; the tab gives it even when the row has no width left.
      const zoom = r.width / tab.offsetWidth || 1;
      if (el.classList.contains('vtabs')) {
        const shift = r.top < b.top ? r.top - b.top : Math.max(0, r.bottom - b.bottom);
        bar.scrollTop += shift / zoom;
        continue;
      }
      // A row with no room for the fades beside the tab gives them up; narrower than the tab, it shows its start.
      const edge = Math.min(EDGE, Math.max(0, (b.width - r.width) / 2));
      const shift =
        r.left < b.left + edge || r.width > b.width - 2 * edge
          ? r.left - (b.left + edge)
          : Math.max(0, r.right - (b.right - edge));
      bar.scrollLeft += shift / zoom;
      fade(bar);
    }
  };
}
