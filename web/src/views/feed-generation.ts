import { openActivityFeed } from '../engine/activity-feed.ts';
import type { Engine, SubHandlers } from '../engine/client.ts';
import { createFeedSound, type FeedSound } from './feed-sound.ts';
import { canMeasureReferenceViewport } from './reference-slot.ts';

/** A closed subscription must not mutate the current view, even if its callbacks were queued. */
export function createFeedGeneration(engine: Engine, sound?: Omit<FeedSound, 'ready'>) {
  let seated = false;
  let followsHead = true;
  const arrivals = sound && createFeedSound({ ...sound, ready: () => seated && followsHead });
  let generation = 0;
  return {
    next(): Engine['open'] {
      const token = ++generation;
      arrivals?.clear();
      seated = false;
      followsHead = true;
      function guard<A extends unknown[]>(fn: ((...args: A) => void) | undefined) {
        return (...args: A): void => {
          if (token === generation) fn?.(...args);
        };
      }
      return (query, handlers, owner, options) => {
        const guarded: SubHandlers = {
          rows: guard((rows, top, bottom) => {
            arrivals?.rows(rows);
            arrivals?.clear();
            seated = true;
            handlers.rows(rows, top, bottom);
          }),
          patch: guard((ops) => {
            arrivals?.patch(ops);
            handlers.patch(ops);
          }),
          live: guard((id) => arrivals?.live(id)),
          timeline: guard(handlers.timeline),
          timeWindow: guard(handlers.timeWindow),
          fresh: guard(handlers.fresh),
          state: guard(handlers.state),
        };
        const sub =
          query.source === 'activity'
            ? openActivityFeed(engine, query.account, guarded)
            : engine.open(query, guarded, owner, {
                ...options,
                referenceViewport: canMeasureReferenceViewport(),
              });
        return {
          ...sub,
          window(anchor, before, after, liveAbove, headThrough) {
            arrivals?.clear();
            seated = false;
            followsHead = anchor === 'top' || liveAbove === true;
            sub.window(anchor, before, after, liveAbove, headThrough);
          },
          visible(on) {
            if (!on) arrivals?.clear();
            sub.visible(on);
          },
        };
      };
    },
  };
}
