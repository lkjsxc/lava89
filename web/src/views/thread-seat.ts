import type { ListRow } from './feed-draw.ts';
import type { Keeper, Place } from './feed-place.ts';

/** Seat the focus once. Missing ancestors can arrive at any time; preserve that first
 * screen position until the reader moves. A restored reading place takes precedence. */
export function createThreadSeat(
  el: HTMLElement,
  tail: HTMLElement,
  keeper: Keeper,
  seated: boolean,
  nodeFor: (key: string) => HTMLElement | undefined,
) {
  let moved = seated;
  let landing: number | undefined;
  let focusKey: string | undefined;
  const release = (): void => {
    moved = true;
    el.removeEventListener('focusin', replyFocus);
  };
  const replyFocus = (event: FocusEvent): void => {
    // Reply may focus its editor from another view before there is any pointer or key event here.
    if (event.target instanceof HTMLElement && event.target.closest('.tsay')) release();
  };
  if (!seated) el.addEventListener('focusin', replyFocus);
  for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const)
    el.addEventListener(type, release, { passive: true, once: true });
  return {
    landing: () => !moved,
    place: (): Place | undefined =>
      !moved && focusKey && landing !== undefined ? { key: focusKey, off: landing } : undefined,
    seat(rows: readonly ListRow[]): void {
      const focus = rows.find((row) => row.kind === 'note' && row.thread?.role === 'focus');
      const node = focus && nodeFor(focus.key);
      if (!node) return;
      focusKey = focus.key;
      const top = node.getBoundingClientRect().top;
      const above = top - el.getBoundingClientRect().top + el.scrollTop;
      const say = el.querySelector('.tsay')?.getBoundingClientRect().bottom ?? 0;
      const whole = Math.max(node.getBoundingClientRect().bottom, say) - top;
      const initial = Math.round(
        Math.max(0, Math.min(above, el.clientHeight / 3, el.clientHeight - whole)),
      );
      if (!moved) landing ??= initial;
      const want = moved ? initial : Math.min(Math.max(0, above), landing ?? initial);
      const below = tail.getBoundingClientRect().top - top;
      tail.style.height = `${Math.max(0, Math.ceil(el.clientHeight - want - below))}px`;
      if (!moved) keeper.set({ key: focus.key, off: want }, true);
    },
  };
}
