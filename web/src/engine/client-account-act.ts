import type { Engine } from './client.ts';
import type { createDmFlushers } from './client-dm-flush.ts';
import { removeAccountPush } from './client-push.ts';

type Act = Engine['act'];

/** Account removal clears push first; a lock on an engine before version 8 waits for pending DM flushes. */
export function accountAct(
  act: Act,
  flushers: ReturnType<typeof createDmFlushers>,
  version: () => number,
): Act {
  return (action, watch) => {
    if (action.a === 'account.remove') return removeAccountPush(act, action, watch);
    if (action.a !== 'account.lock' || version() >= 8 || !flushers.has(action.pubkey))
      return act(action, watch);
    return flushers
      .run(action.pubkey)
      .then((ok) =>
        ok
          ? act(action, watch)
          : { t: 'result', req: 'private-lock', ok: false, error: { code: 'internal' } },
      );
  };
}
