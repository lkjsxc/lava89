// One finite request per port. Never replay or merge messages from different owners.
import type { Transport } from './client-transport.ts';
import type { FollowCareQuery, FollowCareState, FromEngine } from './protocol.ts';

/** The protocol that brought these reads (docs/engine-proposals/2026-12-14-follow-care.md). */
export const FOLLOW_CARE_SINCE = 33;
/** `follow.many` for the people recovered copies name, without a pack. */
export const FOLLOW_AGAIN_SINCE = 39;

/** `replaced`: another owner on this page took the one request. It is not scope loss: the replaced owner waits
 * for its reader rather than reclaiming the request, so two Follow care tabs never revoke each other in turn. */
export type FollowCareLoss = 'unavailable' | 'revoked' | 'replaced';
type Lost = (reason: FollowCareLoss) => void;
type Receive = (state: FollowCareState) => void;
type Request = {
  req: string;
  next: number;
  generation?: string;
  accountEpoch?: string;
  receive?: Receive;
  lost: Lost;
};

export function createFollowCare(transport: Transport, signal: AbortSignal) {
  let current: Request | undefined;
  let available = false;
  let active: string | undefined;
  let serial = 0;
  function close(reason?: 'revoked' | 'replaced') {
    const request = current;
    if (!request) return;
    current = undefined;
    transport.post({ t: 'follow-care.cancel', req: request.req });
    if (reason) request.lost(reason);
  }
  const revoke = () => close('revoked');
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.visibilityState === 'hidden') revoke();
    },
    { signal },
  );
  window.addEventListener('pagehide', revoke, { signal });
  signal.addEventListener('abort', () => close(), { once: true });
  return {
    start(query: FollowCareQuery, receive: Receive, lost: Lost): () => void {
      if (signal.aborted || !available || document.visibilityState === 'hidden') {
        lost('unavailable');
        return () => {};
      }
      close('replaced');
      if (signal.aborted) {
        lost('unavailable');
        return () => {};
      }
      const req = `fc${++serial}`;
      current = { req, next: 0, receive, lost };
      transport.post({ t: 'follow-care.start', req, query });
      return () => {
        if (current?.req === req) close();
      };
    },
    receive(msg: FromEngine): boolean {
      if (msg.t === 'ready') {
        // The mock answers from its fixture world (mock/follow-care.ts).
        available = msg.version >= FOLLOW_CARE_SINCE && !msg.indirect && !msg.accountError;
        if (!available) revoke();
      } else if (msg.t === 'reconnect') {
        available = false;
        revoke();
      } else if (msg.t === 'accounts') {
        if (active !== msg.active) revoke();
        active = msg.active;
      }
      if (msg.t !== 'follow-care.state') return false;
      const request = current;
      if (!request || msg.req !== request.req) return true;
      // A completed request can still lose its evidence scope. Keep only
      // the identity and loss callback. Never replay terminal or late data.
      if (msg.update.kind === 'revoked') {
        current = undefined;
        request.lost('revoked');
        return true;
      }
      const receive = request.receive;
      if (!receive) return true;
      request.accountEpoch ??= msg.accountEpoch;
      request.generation ??= msg.generation;
      if (
        request.accountEpoch !== msg.accountEpoch ||
        request.generation !== msg.generation ||
        msg.sequence !== request.next ||
        document.visibilityState === 'hidden' ||
        (msg.update.kind === 'started' && active && msg.update.account !== active)
      ) {
        revoke();
        return true;
      }
      request.next++;
      if (msg.update.kind === 'finished') {
        const outcome = msg.update.outcome.kind;
        if (outcome === 'failed' || outcome === 'cancelled') current = undefined;
        else request.receive = undefined;
      }
      receive(msg);
      return true;
    },
  };
}
