import type { ReactorRow, ReposterRow } from '../engine/activity-types.ts';
import type { ViewEnv } from './registry.ts';

type ActivityRow = ReactorRow | ReposterRow;
type ActivityKind = ActivityRow['kind'];
type Watch = { fetch: boolean; release?: () => void; cancelled?: boolean };

export function createActivityPages<Kind extends ActivityKind>(o: {
  activity: NonNullable<ViewEnv['engine']['activity']>;
  me: ViewEnv['engine']['me'];
  id: string;
  kind: Kind;
  limit: number;
  hasAct: (row: Extract<ActivityRow, { kind: Kind }>, id: string) => boolean;
  draw: (
    pages: ReadonlyMap<number, readonly Extract<ActivityRow, { kind: Kind }>[]>,
    pending: boolean,
    more: (() => void) | undefined,
  ) => void;
}) {
  type PageRow = Extract<ActivityRow, { kind: Kind }>;
  // At most one watch and one page per requested offset. The engine caps the list at 6,000 events.
  const requests = new Map<number, Watch>();
  const pages = new Map<number, readonly PageRow[]>();
  let open = false;
  let next: number | null = null;
  let tail = 0;
  let observer: IntersectionObserver | undefined;

  const cancel = (offset: number): void => {
    const watch = requests.get(offset);
    if (!watch) return;
    requests.delete(offset);
    watch.cancelled = true;
    watch.release?.();
  };
  const cancelAll = (): void => {
    for (const offset of requests.keys()) cancel(offset);
  };
  // Reads stopped while the list was out of sight, by offset, with whether each asked the relays: at most one per page.
  const cut = new Map<number, boolean>();
  const paint = (): void => {
    const pending = requests.size > 0;
    o.draw(pages, pending, !pending && next !== null ? more : undefined);
  };
  function more(): void {
    if (open && next !== null) load(next, false);
  }
  function load(offset: number, fetch: boolean, paintPending = true): void {
    cancel(offset);
    const watch: Watch = { fetch };
    requests.set(offset, watch);
    const account = o.me();
    watch.release = o.activity.watch(
      { kind: o.kind, id: o.id, offset, limit: o.limit, fetch, ...(account ? { account } : {}) },
      (out) => {
        if (requests.get(offset) !== watch) return;
        pages.set(
          offset,
          out.rows.filter((row): row is PageRow => row.kind === o.kind),
        );
        if (offset >= tail) [tail, next] = [offset, out.next];
        // The client releases settled replies. Dropping our ownership before drawing also handles synchronous replies.
        if (!out.pending) requests.delete(offset);
        paint();
      },
    );
    if (watch.cancelled) watch.release();
    else if (paintPending && requests.get(offset) === watch) paint();
  }

  return {
    isOpen: () => open,
    open(anchor: HTMLElement): void {
      open = true;
      load(0, true);
      if (typeof IntersectionObserver === 'undefined') return;
      const visibility = new IntersectionObserver((entries) => {
        if (observer !== visibility) return;
        const seen = entries.at(-1)?.isIntersecting;
        // A reader returning to a disclosure without a page gets a cache-only read.
        if (seen === false) {
          for (const [offset, watch] of requests)
            if (pages.has(offset)) cut.set(offset, watch.fetch);
          cancelAll();
        } else if (seen && !requests.size && !pages.size) load(0, false);
        else if (seen) {
          // Pages already drawn still say "Loading": finish those reads, or the line stays under a whole list for good.
          const again = [...cut];
          cut.clear();
          for (const [offset, fetch] of again) load(offset, fetch, false);
        }
      });
      observer = visibility;
      visibility.observe(anchor);
    },
    close(): void {
      open = false;
      observer?.disconnect();
      observer = undefined;
      cancelAll();
      cut.clear();
      pages.clear();
      [next, tail] = [null, 0];
    },
    refresh(id: string): void {
      if (!open) return;
      for (const [offset, rows] of pages) {
        // Keep the rendered act controls while the cache-only refresh is in flight.
        if (rows.some((row) => o.hasAct(row, id))) load(offset, false, false);
      }
    },
  };
}
