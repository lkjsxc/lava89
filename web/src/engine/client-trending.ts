import type { Transport } from './client-transport.ts';
import type { FromEngine } from './protocol.ts';
import type { TrendingOutput, TrendingQuery } from './trending-types.ts';

type Listener = (message: TrendingOutput | undefined) => void;
type Watch = {
  req: string;
  account?: string;
  generation?: string;
  epoch?: string;
  sequence: number;
  published: boolean;
  listen: Listener;
  timer: ReturnType<typeof setTimeout>;
};

// One request per port. Keep the latest listener after publication for revocation.
// undefined clears any held data on local loss of ownership or transport.
export function createTrending(transport: Transport, active: () => string | undefined) {
  let serial = 0;
  let current: Watch | undefined;
  function close(entry: Watch | undefined, notify: boolean) {
    if (!entry || entry !== current) return;
    current = undefined;
    clearTimeout(entry.timer);
    transport.post({ t: 'trending.cancel', req: entry.req });
    if (notify) entry.listen(undefined);
  }
  return {
    watch(query: TrendingQuery, listen: Listener): () => void {
      close(current, true);
      const req = `trending-${++serial}`;
      const entry: Watch = {
        req,
        account: active(),
        sequence: 0,
        published: false,
        listen,
        timer: setTimeout(() => close(entry, true), 5000),
      };
      current = entry;
      transport.post({ t: 'trending.start', req, query });
      return () => close(entry, false);
    },
    receive(message: FromEngine): boolean {
      const entry = current;
      if (
        message.t === 'reconnect' ||
        (message.t === 'accounts' && entry?.account !== message.active)
      )
        close(entry, true);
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
