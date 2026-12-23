import type { Row } from '../engine/protocol.ts';
import { rowTime } from './row-time.ts';

/** Search suggestions precede a note window; they never consume its note budget. */
export function feedWindow(kind: string, rows: readonly Row[]) {
  let start = ['profile', 'channel', 'relay', 'live'].includes(rows[0]?.kind ?? '') ? 1 : 0;
  if (kind === 'search') while (start < rows.length && rows[start]?.kind === 'person') start++;
  return {
    first: rows[start]?.key,
    last: start < rows.length ? rows.at(-1)?.key : undefined,
    count: rows.length - start,
  };
}

/** The last read head: the newest row not dated ahead of now, and the rows dated ahead of it. A post
 *  dated ahead stays on top while ordinary posts arrive below it, so it cannot mark what was read. */
export function readHead(kind: string, rows: readonly Row[], now = Date.now()) {
  const { first } = feedWindow(kind, rows);
  const start = rows.findIndex((row) => row.key === first);
  if (start < 0) return { head: first, ahead: [] };
  const at = rows.findIndex((row, i) => i >= start && rowTime(row) <= now);
  if (at < 0) return { head: first, ahead: [] };
  return { head: rows[at]?.key, ahead: rows.slice(start, at).map((row) => row.key) };
}

function freshRows(
  rows: readonly Row[],
  boundary: string,
  reading: string | undefined,
  ahead: readonly string[],
) {
  if (!rows.some((row) => row.key === boundary)) return;
  let count = 0;
  for (const row of rows) {
    if (row.key === boundary || row.key === reading) break;
    if (ahead.includes(row.key)) continue;
    if (row.kind === 'note' || row.kind === 'notification' || row.kind === 'following') count++;
  }
  return count;
}

export function heldFresh(
  rows: readonly Row[],
  { head: boundary, ahead = [] }: { head?: string; ahead?: readonly string[] },
  reading: string | undefined,
  outside: { count: number; own: boolean },
  outsideBaseline: number | undefined,
) {
  const above = outside.count;
  const own = above > 0 ? outside.own : isOwnNote(rows.find((row) => !ahead.includes(row.key)));
  if (!boundary) return { count: above, more: false, own };
  const count = freshRows(rows, boundary, reading, ahead);
  const more = above > (count === undefined ? (outsideBaseline ?? above) : 0);
  return { count: (more ? freshRows(rows, boundary, undefined, ahead) : count) ?? 0, more, own };
}

function isOwnNote(row: Row | undefined): boolean {
  return row?.kind === 'note' && row.mine.own;
}
