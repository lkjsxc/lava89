import type { AppletEvent, Query, Row } from '../engine/protocol.ts';
import type { ViewEnv } from '../views/registry.ts';
import type { Envelope } from './napplet-inner.ts';
import {
  finiteNappletRead,
  firstPage,
  nappletRead,
  object,
  rawEvents,
  type Selector,
  settled,
} from './napplet-reads.ts';
import { confirmAppletPost } from './publish-confirm.ts';

type Send = (message: Envelope) => void;
const encoder = new TextEncoder();
const windowSize = 100;
const types = new Set([
  'relay.subscribe',
  'relay.close',
  'relay.query',
  'relay.publish',
  'relay.publishEncrypted',
]);
const readQuery = (env: ViewEnv, filters: readonly Selector[], finite = false): Query => ({
  source: 'custom',
  account: env.engine.me() || undefined,
  applet: { filters, events: true, finite },
});
const filterList = (value: unknown): Selector[] | undefined => {
  if (!Array.isArray(value) || value.length === 0 || value.length > 4) return;
  const filters = value.map(object);
  if (filters.some((filter) => !filter)) return;
  if (encoder.encode(JSON.stringify(filters)).length > 16 * 1024) return;
  return filters as Selector[];
};

function publication(value: unknown): Pick<AppletEvent, 'kind' | 'content' | 'tags'> | undefined {
  const event = object(value);
  if (!event) return;
  const { kind, tags, content } = event;
  const list = tags ?? [];
  if (
    typeof kind !== 'number' ||
    !Number.isInteger(kind) ||
    kind < 0 ||
    kind > 65535 ||
    typeof content !== 'string' ||
    encoder.encode(content).length > 65536 ||
    !Array.isArray(list) ||
    list.length > 1000 ||
    !list.every(
      (tag) =>
        Array.isArray(tag) &&
        tag.length > 0 &&
        tag.length <= 32 &&
        tag.every((field) => typeof field === 'string'),
    )
  )
    return;
  return { kind, content, tags: list };
}

function boundedEvents(rows: readonly Row[]): { event: AppletEvent }[] {
  let bytes = 0;
  return rawEvents(rows).flatMap((event) => {
    bytes += encoder.encode(JSON.stringify(event)).length;
    return bytes <= 100 * 1024 ? [{ event }] : [];
  });
}

export function createNappletRelay(
  env: ViewEnv,
  owner: HTMLElement,
  title: string,
  publisher: string,
  lifetime: AbortSignal,
) {
  // A maximum of eight logical live windows, four finite reads and one confirmation per tab.
  type Live = { start(): void; stop(): void; close(reason?: string): void };
  const live = new Map<string, Live>();
  const queries = new Set<AbortController>();
  let confirmation: (() => void) | undefined;
  let publishing = false;
  let paused = false;
  let activity = new AbortController();
  const cancelReads = (): void => {
    activity.abort();
    for (const controller of queries) controller.abort();
    confirmation?.();
  };
  const release = (reason: string): void => {
    for (const sub of live.values()) sub.close(reason);
    cancelReads();
    if (!paused && !lifetime.aborted) activity = new AbortController();
  };
  lifetime.addEventListener('abort', () => release('closed'), { once: true });

  function setPaused(value: boolean): void {
    if (paused === value || lifetime.aborted) return;
    paused = value;
    if (paused) {
      for (const sub of live.values()) sub.stop();
      cancelReads();
    } else {
      activity = new AbortController();
      for (const sub of live.values()) sub.start();
    }
  }

  function readSubscription(subId: string, filters: readonly Selector[], send: Send): void {
    const query = readQuery(env, filters);
    let installed = new Set<string>(); // Bounded by the visible window of 100 rows.
    let eose = false;
    let disconnect: (() => void) | undefined;
    const sub: Live = {
      start() {
        if (paused || lifetime.aborted || disconnect) return;
        disconnect = nappletRead(
          env.engine,
          query,
          windowSize,
          (rows, state) => {
            if (state?.phase === 'failed' || state?.customFeedNotices?.length) {
              sub.close('read failed');
              return;
            }
            const events = boundedEvents(rows);
            // Before EOSE a filter's `limit` bounds what this device already holds; every later event is new.
            const page = eose
              ? undefined
              : firstPage(
                  filters,
                  events.map(({ event }) => event),
                );
            for (const result of events) {
              if (installed.has(result.event.id) || (page && !page.has(result.event))) continue;
              send({ type: 'relay.event', subId, result });
            }
            installed = new Set(events.map(({ event }) => event.id));
            if (!eose && settled(state)) {
              eose = true;
              send({ type: 'relay.eose', subId });
            }
          },
          owner,
        );
      },
      stop() {
        disconnect?.();
        disconnect = undefined;
      },
      close(reason) {
        live.delete(subId);
        sub.stop();
        send({ type: 'relay.closed', subId, reason });
      },
    };
    live.set(subId, sub);
    sub.start();
  }

  const receive = async (message: Envelope, send: Send): Promise<void> => {
    const { type, id, subId, relay } = message;
    if (!types.has(type) || lifetime.aborted) return;
    if (paused && type !== 'relay.subscribe' && type !== 'relay.close') return;
    const response = { type: `${type}.result`, id };
    if (type === 'relay.publishEncrypted')
      return send({ ...response, ok: false, error: 'unsupported' });
    if (type === 'relay.publish') {
      const event = publication(message.event);
      if (!event || publishing || !env.visible.get())
        return send({ ...response, ok: false, error: 'denied' });
      publishing = true;
      const active = activity.signal;
      const answer = await new Promise<Parameters<Parameters<typeof confirmAppletPost>[3]>[0]>(
        (resolve) => {
          confirmation = confirmAppletPost(env, title, event, resolve, publisher);
        },
      );
      confirmation = undefined;
      if (answer.ok && answer.value && !active.aborted && !lifetime.aborted) {
        const query = readQuery(env, [{ ids: [answer.value], kinds: [event.kind], limit: 1 }]);
        const signed = await finiteNappletRead(
          env.engine,
          query,
          1,
          active,
          (rows, end) => rawEvents(rows)[0] ?? (end ? null : undefined),
          false,
          owner,
        );
        send({ ...response, ok: true, eventId: answer.value, event: signed ?? undefined });
      } else if (!lifetime.aborted) {
        send({ ...response, ok: false, error: answer.error ?? 'publish failed' });
      }
      publishing = false;
      return;
    }
    if (type === 'relay.close') {
      if (typeof subId === 'string') live.get(subId)?.close();
      return;
    }
    const filters = filterList(message.filters);
    if (type === 'relay.subscribe') {
      if (typeof subId !== 'string' || subId.length === 0 || subId.length > 64) return;
      if (live.has(subId)) return;
      if (!filters || live.size >= 8 || relay !== undefined)
        return send({ type: 'relay.closed', subId, reason: 'denied' });
      readSubscription(subId, filters, send);
      return;
    }
    if (!filters || queries.size >= 4) return send({ ...response, error: 'denied' });
    const ctrl = new AbortController();
    queries.add(ctrl);
    const cap = Math.min(
      windowSize,
      ...filters.map(({ limit }) => (typeof limit === 'number' ? limit : 50)),
    );
    const answer = await finiteNappletRead(
      env.engine,
      readQuery(env, filters, true),
      windowSize,
      ctrl.signal,
      (rows, end, state) => {
        if (state?.customFeedNotices?.length || (state?.phase === 'failed' && !rows.length))
          return { error: 'read failed' };
        if (!end) return;
        const events = boundedEvents(rows);
        const complete =
          state?.phase === 'done' &&
          settled(state) &&
          events.length === rows.length &&
          rows.length < cap;
        return { events, complete };
      },
      false,
      owner,
    );
    queries.delete(ctrl);
    if (!lifetime.aborted) send({ ...response, ...(answer ?? { error: 'read cancelled' }) });
  };
  return { receive, release, setPaused };
}
