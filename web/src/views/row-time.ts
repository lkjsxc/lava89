// When a row happened and which row is at the top of a tile: what the time rail (time-rail.ts) and a moment tab read
// the reading place from (docs/interface-time.md). Nothing here draws.
import { clockOf, dayOf } from '../shared/format.ts';
import type { ListRow } from './feed-draw.ts';

export type RailRow = ListRow | { readonly kind: 'dm'; readonly key: string; readonly at: number };

/** When a row happened (0: a row without a time, such as a profile's header). A repost reads as the repost's time. */
export const rowTime = (row: RailRow | undefined): number =>
  row?.kind === 'note'
    ? (row.readingAt ?? row.repostedBy?.at ?? row.at)
    : row?.kind === 'notification' || row?.kind === 'dm' || row?.kind === 'following'
      ? row.at
      : 0;
/** `at` in words: always the whole local date and time, whatever the list spans. Pure, tested. */
export const timeText = (at: number): string => `${dayOf(at)} ${clockOf(at)}`;

export function rowNode(list: HTMLElement, key: string): HTMLElement | undefined {
  for (const node of list.children)
    if (node instanceof HTMLElement && node.dataset.key === key) return node;
}

/** The first row with a time at or below the top of the tile (rows are in order: found by halving). */
export function topRow(
  el: HTMLElement,
  list: HTMLElement,
  row: (key: string) => RailRow | undefined,
): RailRow | undefined {
  const top = el.getBoundingClientRect().top;
  const kids = list.children;
  let lo = 0;
  let hi = kids.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((kids[mid] as Element).getBoundingClientRect().bottom > top + 1) hi = mid;
    else lo = mid + 1;
  }
  for (let i = lo; i < kids.length; i++) {
    const found = row((kids[i] as HTMLElement).dataset.key ?? '');
    if (rowTime(found)) return found;
  }
}
