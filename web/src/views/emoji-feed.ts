// One engine subscription of emoji sets whose rows the Custom emoji home keeps for drawing. Each visible part of the
// home owns one; changing what it shows opens a new query (the engine scopes, the view never filters a sample).
import type { Subscription } from '../engine/client.ts';
import { isEmojiDiscoveryRow } from '../engine/emoji-sets.ts';
import { applyOps } from '../engine/ops.ts';
import type { EmojiDiscoveryRow, Query, SubState } from '../engine/protocol.ts';
import type { ViewEnv } from './registry.ts';

const WINDOW = 140; // Scoped catalogs hold at most 128 sets; the recent sample fewer.
/** A pasted coordinate or naddr is looked up directly; the engine decides whether it is valid. */
export const isReference = (text: string): boolean => /^(nostr:)?naddr1|^30030:/i.test(text.trim());
export const settled = (s: SubState | undefined): boolean =>
  !!s && (s.phase === 'done' || (s.phase === 'live' && s.relaysAnswered >= s.relaysAsked));

export type Feed = ReturnType<typeof createFeed>;
export function createFeed(env: ViewEnv, changed: () => void) {
  let sub: Subscription | undefined;
  let key: string | undefined;
  const feed = {
    rows: [] as readonly EmojiDiscoveryRow[],
    state: undefined as SubState | undefined,
    /** Opens `query`, or keeps the open one when it asks for the same thing (unless `fresh`). */
    open(query: Query, fresh = false): void {
      const next = JSON.stringify(query);
      if (sub && next === key && !fresh) return;
      sub?.close();
      key = next;
      feed.rows = [];
      feed.state = undefined;
      sub = env.engine.open(query, {
        rows: (rows) => ((feed.rows = rows.filter(isEmojiDiscoveryRow)), changed()),
        patch: (ops) => (
          (feed.rows = applyOps(feed.rows, ops).filter(isEmojiDiscoveryRow)), changed()
        ),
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
