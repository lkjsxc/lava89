// Adapt bounded activity reads to the ordinary feed subscription. The retained index and
// grouping live in the engine; only a requested window and its rail positions cross the wire.
import type { ActivityCursor, ActivityOutput, ActivityWindowRequest } from './activity-types.ts';
import type { Engine, SubHandlers, Subscription } from './client-api.ts';

const HEAD: ActivityCursor = { at: Number.MAX_SAFE_INTEGER, key: '' };
const CACHE_MS = 10_000;
const RELAY_MS = 60_000;
const HISTORY_READS = 4;

export function openActivityFeed(
  engine: Engine,
  account: string | undefined,
  handlers: SubHandlers,
): Subscription {
  let want: ActivityWindowRequest = { anchor: 'top', before: 0, after: 60 };
  let history: ActivityCursor | undefined = HEAD;
  let initialized = false;
  let active = false;
  let closed = false;
  let version = 0;
  let generation = 0;
  let lastHead = 0;
  let budget = HISTORY_READS;
  let timer: ReturnType<typeof setInterval> | undefined;
  let cache: (() => void) | undefined;
  let network: (() => void) | undefined;
  let scheduled = false;
  let dirty = true;
  let latest: ActivityOutput | undefined;
  let latestVersion = -1;

  const state = (phase: 'cache' | 'live' | 'done' | 'failed'): void =>
    handlers.state?.({ phase, relaysAsked: 0, relaysAnswered: 0 });

  function paint(out: ActivityOutput, v: number): void {
    if (!active || closed || v !== version) return;
    if (!out.window) {
      if (out.failed) state('failed');
      return;
    }
    latest = out;
    latestVersion = v;
    const w = out.window;
    const rows = out.rows.filter((r) => r.kind === 'following');
    // The rail pairs its positions with the row revision, as it does for ordinary subscriptions.
    handlers.rows(rows, w.atTop, w.cachedEnd && !history && !network);
    handlers.timeline?.({ ...w.timeline, older: Boolean(history) });
    handlers.fresh?.(w.above, false);
    state(out.failed ? 'failed' : !initialized || network ? 'cache' : history ? 'live' : 'done');
  }

  function read(position?: ActivityCursor): void {
    if (!active || closed || !account || !engine.activity) return;
    const fetch = position !== undefined;
    const token = generation;
    const v = version;
    const initial = !initialized;
    let settled = false;
    const release = engine.activity.watch(
      { kind: 'following', account, window: want, cursor: position, fetch },
      (out) => {
        if (closed || !active || token !== generation) return;
        if (!out.pending) {
          settled = true;
          if (fetch) {
            network = undefined;
            if (!out.failed) {
              if (initial || position !== HEAD) history = out.cursor;
              initialized = true;
            }
          } else cache = undefined;
        }
        paint(out, v);
        if (!out.pending) {
          if (v !== version) dirty = true;
          // Failed reads must not become a tight retry loop.
          if (!out.failed) schedule();
        }
      },
    );
    if (!settled) {
      if (fetch) network = release;
      else cache = release;
    }
  }

  function pump(): void {
    if (!active || closed) return;
    if (!account || !engine.activity) {
      history = undefined;
      handlers.rows([], true, true);
      state('done');
      return;
    }
    if (!initialized && !network && Date.now() - lastHead >= RELAY_MS) {
      dirty = false;
      lastHead = Date.now();
      read(HEAD);
      return;
    }
    if (dirty && !cache) {
      dirty = false;
      read();
      return;
    }
    if (!network && initialized && Date.now() - lastHead >= RELAY_MS) {
      lastHead = Date.now();
      read(HEAD);
      return;
    }
    // Read the next bounded relay page only when the requested window reaches the
    // cache edge or crosses the last potentially saturated relay selector.
    const tail = latest?.rows.at(-1);
    const needOlder =
      latestVersion === version &&
      latest?.window &&
      (latest.window.cachedEnd || (tail?.kind === 'following' && history && tail.at <= history.at));
    if (!network && initialized && history && budget > 0 && needOlder) {
      budget--;
      read(history);
    }
  }
  function schedule(): void {
    if (scheduled || closed || !active) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      pump();
    });
  }
  const stop = (): void => {
    generation++;
    cache?.();
    network?.();
    cache = network = undefined;
    clearInterval(timer);
    timer = undefined;
  };
  return {
    id: 'activity-feed',
    near() {},
    window(anchor, before, after, _liveAbove, headThrough) {
      const next = { anchor, before, after, headThrough };
      if (JSON.stringify(want) !== JSON.stringify(next)) budget = HISTORY_READS;
      want = next;
      version++;
      dirty = true;
      schedule();
    },
    visible(on) {
      if (closed || on === active) return;
      active = on;
      if (!on) return stop();
      dirty = true;
      budget = HISTORY_READS;
      schedule();
      timer = setInterval(() => {
        dirty = true;
        budget = HISTORY_READS;
        schedule();
      }, CACHE_MS);
    },
    close() {
      closed = true;
      active = false;
      stop();
    },
  };
}
