import type { Transport } from './client-transport.ts';
import type { FromEngine } from './protocol.ts';
import { TRENDING_SINCE, type TrendingOutput, type TrendingQuery } from './trending-types.ts';

type Listener = (message: TrendingOutput | undefined) => void;
type Watch = {
  req: string;
  account?: string;
  generation?: string;
  epoch?: string;
  sequence: number;
  published: boolean;
  sent: boolean;
  query: TrendingQuery;
  listen: Listener;
  timer: ReturnType<typeof setTimeout>;
};

// One request per port. Keep the latest listener after publication for revocation.
// undefined clears any held data on local loss of ownership or transport.
// Nothing reaches an engine that has not said (since its last reconnect) that it speaks Trending: a start waits
// for `ready`, and an older engine gets no frame at all, only a local loss.
export function createTrending(transport: Transport) {
  let serial = 0;
  let active: string | undefined;
  let current: Watch | undefined;
  let version: number | undefined;
  function close(entry: Watch | undefined, notify: boolean, cancel = true) {
    if (!entry || entry !== current) return;
    current = undefined;
    clearTimeout(entry.timer);
    if (cancel && entry.sent) transport.post({ t: 'trending.cancel', req: entry.req });
    if (notify) entry.listen(undefined);
  }
  function send(entry: Watch | undefined) {
    if (!entry || entry !== current || entry.sent || version === undefined) return;
    if (version < TRENDING_SINCE) return close(entry, true);
    entry.sent = true;
    transport.post({ t: 'trending.start', req: entry.req, query: entry.query });
  }
  return {
    watch(query: TrendingQuery, listen: Listener): () => void {
      const ticket = ++serial;
      close(current, true);
      // A loss listener can synchronously start a newer watch. End this one before it starts.
      if (ticket !== serial) {
        listen(undefined);
        return () => {};
      }
      const req = `trending-${ticket}`;
      const entry: Watch = {
        req,
        account: active,
        sequence: 0,
        published: false,
        sent: false,
        query,
        listen,
        timer: setTimeout(() => close(entry, true), 5000),
      };
      current = entry;
      if (version !== undefined && version < TRENDING_SINCE) queueMicrotask(() => send(entry));
      else send(entry);
      return () => close(entry, false);
    },
    receive(message: FromEngine): boolean {
      const entry = current;
      if (message.t === 'reconnect') {
        // The replacement engine never saw this request and may not know the frame.
        version = undefined;
        close(entry, true, false);
      } else if (message.t === 'ready') {
        version = message.version;
        send(entry);
      } else if (message.t === 'accounts') {
        if (entry?.account !== message.active) close(entry, true);
        active = message.active;
      }
      if (message.t !== 'trending.state' && message.t !== 'trending.invalidated') return false;
      if (!entry || message.req !== entry.req || message.sequence <= entry.sequence) return true;
      if (
        entry.generation !== undefined &&
        (entry.generation !== message.generation || entry.epoch !== message.accountEpoch)
      )
        return true;
      if (message.t === 'trending.invalidated') {
        current = undefined;
        clearTimeout(entry.timer);
      } else {
        const update = message.update;
        if (update.kind === 'started') {
          if (entry.sequence || entry.account !== update.scope.account) {
            close(entry, true);
            return true;
          }
          entry.generation = message.generation;
          entry.epoch = message.accountEpoch;
        } else if (update.kind === 'snapshot') {
          if (!entry.generation || entry.published) return true;
          entry.published = true;
        } else {
          clearTimeout(entry.timer);
          if (!entry.published) current = undefined;
        }
      }
      entry.sequence = message.sequence;
      entry.listen(message);
      return true;
    },
    dispose: () => close(current, false),
  };
}
