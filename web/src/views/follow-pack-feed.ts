// One engine subscription of follow packs (the `follow-packs` source) whose rows a view keeps for drawing. Changing
// the scope opens a new query: the engine scopes, the view never filters a sample.
import type { Subscription } from '../engine/client.ts';
import { type FollowPackRow, isFollowPackRow } from '../engine/follow-pack-types.ts';
import { applyOps } from '../engine/ops.ts';
import type { Query, SubState } from '../engine/protocol.ts';
import type { ViewEnv } from './registry.ts';

const WINDOW = 200; // The engine keeps at most 200 packs per scope.

/** Relays have answered (or there were none to ask): an empty list now means none, not "not yet". */
export const settled = (s: SubState | undefined): boolean =>
  !!s && (s.phase === 'done' || (s.phase === 'live' && s.relaysAnswered >= s.relaysAsked));

export function createPackFeed(env: ViewEnv, changed: () => void) {
  let sub: Subscription | undefined;
  let key: string | undefined;
  const feed = {
    rows: [] as readonly FollowPackRow[],
    state: undefined as SubState | undefined,
    /** Opens `query`, or keeps the open one when it asks for the same thing. */
    open(query: Query): void {
      const next = JSON.stringify(query);
      if (sub && next === key) return;
      sub?.close();
      key = next;
      feed.rows = [];
      feed.state = undefined;
      sub = env.engine.open(query, {
        rows: (rows) => ((feed.rows = rows.filter(isFollowPackRow)), changed()),
        patch: (ops) => ((feed.rows = applyOps(feed.rows, ops).filter(isFollowPackRow)), changed()),
        state: (s) => ((feed.state = s), changed()),
      });
      sub.window('top', 0, WINDOW);
      sub.visible(env.visible.get());
    },
    visible: (on: boolean): void => sub?.visible(on),
    close(): void {
      sub?.close();
      sub = key = undefined;
      feed.rows = [];
      feed.state = undefined;
    },
  };
  return feed;
}
