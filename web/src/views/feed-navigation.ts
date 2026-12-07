import type { Anchor, Row, Timeline } from '../engine/protocol.ts';
import { createFeedHistory } from './feed-history.ts';
import { createFeedPaging, LIMIT, PAGE } from './feed-paging.ts';
import type { Keeper } from './feed-place.ts';
import type { createFeedFrame } from './feed-share.ts';
import type { ViewEnv } from './registry.ts';
import { rowTime } from './row-time.ts';
import { mountTimeRail } from './time-rail.ts';

export function createFeedNavigation(o: {
  el: HTMLElement;
  frame: Pick<ReturnType<typeof createFeedFrame>, 'list' | 'status' | 'tail'>;
  keeper: Keeper;
  env: ViewEnv;
  kind: string;
  candidate(): boolean;
  rows(): readonly Row[];
  head(): string | undefined;
  follow(): void;
  read(): void;
  page(anchor: Anchor, before: number, intent?: 'rail' | 'rail-older'): void;
  retry(): void;
  seekExpired(): void;
}) {
  const { el, keeper, env, kind, frame } = o;
  const usesHistory = () => kind === 'home' && (env.engine.info.get()?.version ?? 0) >= 31;
  const history =
    kind === 'home'
      ? createFeedHistory({
          enabled: () => usesHistory() && env.visible.get(),
          request({ anchor, before, origin }, retry) {
            if (retry) o.retry();
            o.page(anchor, before, origin === 'rail' ? 'rail-older' : undefined);
          },
          land: (key) => keeper.set({ key, off: 0 }, true),
        })
      : undefined;
  if (history) frame.status.before(history.el);
  const paging = createFeedPaging(el, o.follow, o.read);
  const rail = mountTimeRail({
    candidate: o.candidate,
    version: () => env.engine.info.get()?.version ?? 5,
    el,
    list: frame.list,
    tail: frame.tail,
    keeper,
    rows: o.rows,
    head: o.head,
    active: () => env.visible.get() && Boolean(el.closest('.pane.cur')),
    older: history ? (anchor, at, key) => history.rail(anchor, PAGE, at, key) : undefined,
    extending: history?.extending,
    cancelOlder: history ? () => history.reset(true) : undefined,
    seek(anchor) {
      paging.reset();
      o.page(anchor, PAGE, 'rail');
    },
    seekExpired: o.seekExpired,
  });
  const offInfo = env.engine.info.subscribe(rail.sync);
  return {
    usesHistory,
    blocked: rail.busy,
    waiting: () => history?.waiting() ?? false,
    next: paging.next,
    schedule: paging.schedule,
    drawn: rail.rowsChanged,
    window: rail.window,
    rows: (rows: readonly Row[], bottom: boolean) => history?.update(rows, bottom),
    cancelHistory: () => history?.reset(true),
    older(key: string, count: number) {
      const before = Math.min(count, LIMIT);
      if (!history?.tail(key, before, rowTime(o.rows().find((row) => row.key === key))))
        o.page({ key }, before);
    },
    timeline(next: Timeline) {
      rail.timeline(next);
      if (next.olderStalled) history?.stalled();
    },
    reset() {
      rail.reset();
      paging.reset();
      history?.reset();
    },
    dispose() {
      offInfo();
      history?.reset();
      paging.dispose();
      rail.dispose();
    },
  };
}
