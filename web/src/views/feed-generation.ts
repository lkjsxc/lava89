import { openActivityFeed } from '../engine/activity-feed.ts';
import type { Engine, SubHandlers } from '../engine/client.ts';

/** A closed subscription must not mutate the current view, even if its callbacks were queued. */
export function createFeedGeneration(engine: Engine) {
  let generation = 0;
  return {
    next(): Engine['open'] {
      const token = ++generation;
      function guard<A extends unknown[]>(fn: ((...args: A) => void) | undefined) {
        return (...args: A): void => {
          if (token === generation) fn?.(...args);
        };
      }
      return (query, handlers, owner, options) => {
        const guarded: SubHandlers = {
          rows: guard(handlers.rows),
          patch: guard(handlers.patch),
          timeline: guard(handlers.timeline),
          timeWindow: guard(handlers.timeWindow),
          fresh: guard(handlers.fresh),
          state: guard(handlers.state),
        };
        return query.source === 'activity'
          ? openActivityFeed(engine, query.account, guarded)
          : engine.open(query, guarded, owner, options);
      };
    },
  };
}
