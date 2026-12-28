// One popover at a time in the overlay layer: a dropdown menu, or a panel such as the emoji picker. It closes on an
// outside press, Escape, a wheel outside it, a window blur, or a choice, and gives the keyboard back to what opened it.
// Menus have no close button. A scroll event alone closes nothing: a reader scrolls with a press or a wheel, and the
// rest is a list keeping its place as posts arrive (owner Post 435251) or iOS lifting a field above its keyboard.
import { h } from '../shared/h.ts';
import { pressed } from '../shared/keys.ts';
import { createRowMenuAnchor } from './menu-row-anchor.ts';
import { bindTabGrab } from './tab-drag.ts';

export type MenuItem = {
  readonly label: string;
  readonly run: () => void;
  readonly grabTab?: (e: PointerEvent, activate: () => void, close: () => void) => void;
  readonly disabled?: boolean;
  /** Drawn off but still pressed: `run` says why it cannot be done. */
  readonly off?: boolean;
  readonly danger?: boolean;
  /** The key that does the same, shown quietly at the right. */
  readonly key?: string;
  /** A number shown quietly at the right. */
  readonly count?: string;
  /** Drawn before the label (a face). */
  readonly lead?: HTMLElement;
  /** A second, quieter line under the label. */
  readonly sub?: string;
  /** A hairline above this item: it starts another group. */
  readonly sep?: boolean;
};
export type PopoverOpts = {
  /** A panel stays through a window resize (an on-screen keyboard opening) and is only put back in place. */
  readonly panel?: boolean;
  /** Its right edge on the anchor's (an anchor at the right of the bar), not its left. */
  readonly end?: boolean;
  readonly closed?: () => void;
  /** A sheet can stay open while a wallet takes the browser's focus. */
  readonly sheet?: boolean;
  /** Follows the post or act it was opened from across feed redraws. When that is gone a menu closes, a panel stays. */
  readonly followRow?: boolean;
};

let current: (() => void) | undefined;
let panel: HTMLElement | undefined;
let rowMenu: ReturnType<typeof createRowMenuAnchor>;

/** The row an open menu or panel belongs to: a list redraw keeps that row where it is. */
export const menuRowKey = (view: HTMLElement): string | undefined =>
  rowMenu?.view === view ? rowMenu.key : undefined;
/** A menu or panel is open: single keys belong to it, not to what is behind. */
export const popoverOpen = (): boolean => current !== undefined;
let closing = false;
/** The press now ending is the one that closed a menu (row-pointer.ts): what lies under it does not open. */
export const closedMenu = (): boolean => closing;
export const currentPopover = (): HTMLElement | undefined => panel;
export const POPOVER_CLOSED = 'lava89-popover-closed';

/** Shows `el` under `anchor` (above it when there is no room). Returns what closes it. */
export function openPopover(
  layer: HTMLElement,
  anchor: HTMLElement,
  el: HTMLElement,
  opts: PopoverOpts = {},
): () => void {
  current?.();
  const tracked = opts.followRow ? createRowMenuAnchor(anchor) : undefined;
  rowMenu = tracked;
  let frame = 0;
  // What had the keyboard when it opened (a list driven by keys, not the button a key pressed for it).
  const before = document.activeElement as HTMLElement | null;
  const inside = (e: Event): boolean =>
    e.composedPath().includes(el) ||
    (el.classList.contains('tsearch') && !!(e.target as Element).closest?.('[data-tab-search]'));
  const close = (): void => {
    if (current !== close) return;
    current = undefined;
    panel = undefined;
    rowMenu = undefined;
    cancelAnimationFrame(frame);
    const held = el.contains(document.activeElement) || document.activeElement === document.body;
    el.dispatchEvent(new Event(POPOVER_CLOSED));
    el.remove();
    window.removeEventListener('pointerdown', outside, true);
    window.removeEventListener('keydown', key, true);
    window.removeEventListener('wheel', away, true);
    window.removeEventListener('resize', resized);
    window.removeEventListener('blur', close);
    resizeContent?.disconnect();
    const back =
      before?.isConnected && before !== document.body ? before : (tracked?.resolve() ?? anchor);
    if (held && back.isConnected) back.focus({ preventScroll: true });
    opts.closed?.();
  };
  const outside = (e: PointerEvent): void => {
    if (inside(e)) return;
    close();
    closing = true;
    const over = (): void => {
      closing = false;
      window.removeEventListener('pointerdown', over, true);
      window.removeEventListener('keydown', over, true);
    };
    window.addEventListener('pointerdown', over, true);
    window.addEventListener('keydown', over, true);
  };
  const away = (e: Event): void => void (inside(e) || close());
  const key = (e: KeyboardEvent): void => {
    if (pressed(e, 'menuClose')) e.stopPropagation(), e.preventDefault(), close();
  };
  let anchorRect = anchor.getBoundingClientRect();
  const place = (): void => {
    const origin = layer.getBoundingClientRect();
    if (anchor.isConnected) anchorRect = anchor.getBoundingClientRect();
    const a = anchorRect;
    // The popover is zoomed by the UI scale, which also scales its own offsets: undo that.
    const zoom = Number(getComputedStyle(el).zoom) || 1;
    if (el.classList.contains('menu')) el.style.maxHeight = `${(innerHeight - 8) / zoom}px`;
    const m = el.getBoundingClientRect();
    const start = opts.end ? a.right - m.width : a.left;
    const left = Math.max(4, Math.min(start, innerWidth - 4 - m.width));
    const below = a.bottom + 2;
    // From a bar at the bottom edge (by default on a phone), or a tile's tabs below its content, a popover rises: it
    // is fixed by its bottom edge just above the bar, so a list that grows while typing grows upward and never covers
    // the bar.
    const bar = anchor.closest(
      '.bar-bottom .bar, .tabs-bottom .pane:not(.vtabs, .upright) > .strip',
    );
    const edge = bar ? bar.getBoundingClientRect().top : a.top;
    const rise = bar !== null && edge - m.height - 2 >= 4;
    const top = below + m.height <= innerHeight - 4 ? below : Math.max(4, a.top - m.height - 2);
    el.style.left = `${(left - origin.left) / zoom}px`;
    el.style.top = rise ? 'auto' : `${(top - origin.top) / zoom}px`;
    el.style.bottom = rise ? `${(origin.bottom - edge + 2) / zoom}px` : 'auto';
  };
  // The menu itself is never detached. Only its anchor and coordinates change, preserving keyboard focus.
  const follow = (): void => {
    if (current !== close || !tracked) return;
    const next = tracked.resolve();
    if (!next && !opts.panel) return close();
    anchor = next ?? anchor;
    if (!anchor.isConnected) return void (frame = requestAnimationFrame(follow));
    const rect = anchor.getBoundingClientRect();
    if (
      rect.x !== anchorRect.x ||
      rect.y !== anchorRect.y ||
      rect.width !== anchorRect.width ||
      rect.height !== anchorRect.height
    )
      place();
    frame = requestAnimationFrame(follow);
  };
  const resized = (): void => (opts.panel ? place() : close());
  const resizeContent = opts.sheet ? new ResizeObserver(place) : undefined;
  el.style.left = el.style.top = '0';
  el.style.bottom = 'auto';
  layer.append(el);
  place();
  resizeContent?.observe(el);
  current = close;
  panel = el;
  if (tracked) frame = requestAnimationFrame(follow);
  window.addEventListener('pointerdown', outside, true);
  window.addEventListener('keydown', key, true);
  if (!opts.sheet) window.addEventListener('wheel', away, { capture: true, passive: true });
  window.addEventListener('resize', resized);
  if (!opts.sheet) window.addEventListener('blur', close);
  return close;
}

export function openMenu(
  layer: HTMLElement,
  anchor: HTMLElement,
  items: readonly MenuItem[],
  opts: Pick<PopoverOpts, 'end' | 'followRow'> = {},
): void {
  const menu = h(
    'div',
    { class: 'menu', role: 'menu' },
    items.flatMap((it) => {
      const button = h(
        'button',
        {
          role: 'menuitem',
          disabled: it.disabled === true,
          class: it.off ? 'off' : it.danger ? 'danger' : null,
          'aria-disabled': it.off ? true : null,
        },
        it.lead ?? null,
        it.sub
          ? h('span', { class: 'mtext' }, it.label, h('span', { class: 'msub' }, it.sub))
          : it.label,
        it.key ? h('kbd', null, it.key) : null,
        it.count ? h('span', { class: 'mcount' }, it.count) : null,
      );
      const run = (): void => (close(), it.run());
      if (it.grabTab) bindTabGrab(button, (e, activate) => it.grabTab?.(e, activate, close), run);
      else button.addEventListener('click', run);
      return [it.sep ? h('div', { class: 'msep', role: 'separator' }) : null, button];
    }),
  );
  // The keyboard is in the menu from the start: the arrows walk it, Enter chooses, Escape gives the keyboard back.
  const enabled = (): HTMLElement[] => [...menu.querySelectorAll<HTMLElement>('button:enabled')];
  menu.addEventListener('keydown', (e) => {
    const dir = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    const all = enabled();
    if (!dir || !all.length) return;
    e.preventDefault();
    e.stopPropagation();
    const at = all.indexOf(document.activeElement as HTMLElement);
    all[(at + dir + all.length) % all.length]?.focus();
  });
  const close = openPopover(layer, anchor, menu, opts);
  enabled()[0]?.focus({ preventScroll: true });
}
