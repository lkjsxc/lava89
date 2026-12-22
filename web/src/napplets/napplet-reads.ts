import type { Engine } from '../engine/client.ts';
import { applyOps } from '../engine/ops.ts';
import type { AppletEvent, Query, Row, SubState } from '../engine/protocol.ts';

export type Selector = Record<string, unknown>;
export const object = (value: unknown): Selector | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Selector) : undefined;

export function nappletRead(
  engine: Engine,
  query: Query,
  limit: number,
  observe: (rows: readonly Row[], state: SubState | undefined) => void,
  owner?: HTMLElement,
) {
  let rows: readonly Row[] = [];
  let state: SubState | undefined;
  let live = true;
  let pending = false;
  const update = (): void => {
    if (pending) return;
    pending = true;
    queueMicrotask(() => {
      pending = false;
      if (live) observe(rows, state);
    });
  };
  const sub = engine.open(
    query,
    {
      rows(next) {
        rows = next.slice(0, limit);
        update();
      },
      patch(ops) {
        rows = applyOps(rows, ops).slice(0, limit);
        update();
      },
      state(next) {
        state = next;
        update();
      },
    },
    owner,
    { visible: true },
  );
  sub.visible(true);
  sub.window('top', 0, limit, true);
  return () => {
    live = false;
    sub.close();
  };
}

// Relay progress can reach EOSE before the Worker has verified and projected its rows.
export const settled = (state: SubState | undefined): boolean =>
  !!state &&
  (state.phase === 'failed' ||
    (state.phase === 'done' && state.relaysAsked > 0 && state.relaysAnswered >= state.relaysAsked));

/** Whether a filter asks for this event (NIP-01). A `search` is the relay's to judge, so it never rules one out. */
function matches(filter: Selector, event: AppletEvent): boolean {
  const has = (key: string, value: unknown): boolean => {
    const list = filter[key];
    return !Array.isArray(list) || list.includes(value);
  };
  const { since, until } = filter;
  return (
    has('ids', event.id) &&
    has('authors', event.pubkey) &&
    has('kinds', event.kind) &&
    !(typeof since === 'number' && event.created_at < since) &&
    !(typeof until === 'number' && event.created_at > until) &&
    Object.entries(filter).every(
      ([key, list]) =>
        !/^#[A-Za-z]$/.test(key) ||
        !Array.isArray(list) ||
        event.tags.some((tag) => tag[0] === key[1] && list.includes(tag[1])),
    )
  );
}

/** A subscription's first page: of the newest-first `events`, each filter's newest `limit`. */
export function firstPage(
  filters: readonly Selector[],
  events: readonly AppletEvent[],
): Set<AppletEvent> {
  return new Set(
    filters.flatMap((filter) => {
      const found = events.filter((event) => matches(filter, event));
      return typeof filter.limit === 'number' ? found.slice(0, filter.limit) : found;
    }),
  );
}

export const rawEvents = (rows: readonly Row[]): AppletEvent[] =>
  rows.flatMap((row) => (row.kind === 'applet-event' && row.event ? [row.event] : []));

export function finiteNappletRead<T>(
  engine: Engine,
  query: Query,
  limit: number,
  signal: AbortSignal,
  decide: (rows: readonly Row[], end: boolean, state?: SubState) => T | undefined,
  refresh = false,
  owner?: HTMLElement,
): Promise<T | undefined> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(undefined);
    let rows: readonly Row[] = [];
    let current: SubState | undefined;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const abort = (): void => finish(undefined);
    const timer = setTimeout(() => finish(decide(rows, true, current)), 4500);
    const close = nappletRead(
      engine,
      query,
      limit,
      (next, state) => {
        rows = next;
        current = state;
        if (refresh) {
          // A cached row is not the latest replaceable event. Keep the bounded
          // relay read alive, including projection turns following relay progress.
          clearTimeout(quiet);
          if (settled(state)) {
            quiet = setTimeout(() => finish(decide(rows, true, current)), 250);
          }
          return;
        }
        const answer = decide(rows, settled(state), state);
        if (answer !== undefined) finish(answer);
      },
      owner,
    );
    function finish(answer: T | undefined): void {
      clearTimeout(timer);
      clearTimeout(quiet);
      signal.removeEventListener('abort', abort);
      close();
      resolve(answer);
    }
    signal.addEventListener('abort', abort, { once: true });
  });
}
