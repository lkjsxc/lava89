import type { ActivityWindowRequest, FollowingActivityRow } from '../activity-types.ts';
import type { Timeline } from '../protocol.ts';

const LIMIT = 800;
const order = (a: FollowingActivityRow, b: FollowingActivityRow): number =>
  b.at - a.at || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
const monthOf = (at: number): number => {
  const date = new Date(at);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
};

type Indexed = { rows: FollowingActivityRow[]; timeline: Timeline };
export function indexActivity(rows: Iterable<FollowingActivityRow>, older: boolean): Indexed {
  const ordered = [...rows].sort(order);
  const counts = new Map<number, number>();
  const positions = ordered.map((r) => {
    const month = monthOf(r.at);
    const offset = counts.get(month) ?? 0;
    counts.set(month, offset + 1);
    return { key: r.key, month, offset, at: r.at };
  });
  return {
    rows: ordered,
    timeline: {
      supported: true,
      older,
      newest: ordered[0]?.at ?? 0,
      oldest: ordered.at(-1)?.at ?? 0,
      months: [...counts].map(([at, count]) => ({ at, count })),
      positions,
    },
  };
}
export function activityWindow(index: Indexed, want: ActivityWindowRequest) {
  const { rows, timeline } = index;
  const { anchor, before, after, headThrough } = want;
  let at = 0;
  if (anchor !== 'top') {
    at =
      'key' in anchor
        ? rows.findIndex((r) => r.key === anchor.key)
        : 'at' in anchor
          ? rows.findIndex((r) => r.at <= anchor.at)
          : timeline.positions.findIndex(
              (p) => p.month === anchor.month && p.offset === anchor.offset,
            );
    if (at < 0) at = 'key' in anchor ? 0 : Math.max(0, rows.length - 1);
  }
  const start = Math.max(0, at - before);
  const end = Math.min(
    rows.length,
    start + LIMIT,
    Math.max(at + after, headThrough ? rows.findIndex((r) => r.key === headThrough) + 1 : 0),
  );
  const key = anchor === 'top' ? undefined : 'key' in anchor ? anchor.key : rows[at]?.key;
  return { start, end, rows: rows.slice(start, end), key };
}
