// One engine subscription of the `badges` source whose rows the Badges tab keeps for drawing. Each visible part owns
// one; changing what it shows opens a new query (the engine checks and scopes; the view only draws and filters words).
import type { Subscription } from '../engine/client.ts';
import { applyOps } from '../engine/ops.ts';
import type { BadgeHolderRow, BadgeRow, Query, Row, SubState } from '../engine/protocol.ts';
import type { ViewEnv } from './registry.ts';

/** Shown since 32: the source is additive, and the interface and Worker ship in one archive (docs/badges.md). */
export const BADGES_SINCE = 32;
const WINDOW = 330; // At most 120 badges, or one badge and 200 holders.
type Kept = BadgeRow | BadgeHolderRow;
const kept = (row: Row): row is Kept => row.kind === 'badge' || row.kind === 'badge-holder';

/** A typed npub, nprofile, naddr, `30009:` address or 64-hex key: the engine resolves it, the view never decodes. */
export const isReference = (text: string): boolean =>
  /^(nostr:)?(npub1|nprofile1|naddr1)[0-9a-z]+$|^30009:|^[0-9a-f]{64}$/i.test(text.trim());
export const isBadgeReference = (text: string): boolean =>
  /^(nostr:)?naddr1|^30009:/i.test(text.trim());
export const settled = (s: SubState | undefined): boolean =>
  !!s && (s.phase === 'done' || (s.phase === 'live' && s.relaysAnswered >= s.relaysAsked));

/** The query of one view: a reference opens a person or a badge; else the scope. */
export function badgesQuery(account: string, open?: string, show?: 'following' | 'mine'): Query {
  const base = { source: 'badges' as const, ...(account ? { account } : {}) };
  if (!open) return { ...base, ...(show ? { show } : {}) };
  const ref = open.trim().replace(/^nostr:/i, '');
  if (/^[0-9a-f]{64}$/i.test(ref)) return { ...base, pubkey: ref.toLowerCase() };
  if (/^30009:/i.test(ref)) return { ...base, tag: ref };
  return { ...base, ref };
}

export type BadgeFeed = ReturnType<typeof createBadgeFeed>;
export function createBadgeFeed(env: ViewEnv, changed: () => void) {
  let sub: Subscription | undefined;
  let key: string | undefined;
  const feed = {
    rows: [] as readonly Kept[],
    state: undefined as SubState | undefined,
    get badges(): readonly BadgeRow[] {
      return feed.rows.filter((r): r is BadgeRow => r.kind === 'badge');
    },
    get holders(): readonly BadgeHolderRow[] {
      return feed.rows.filter((r): r is BadgeHolderRow => r.kind === 'badge-holder');
    },
    /** Opens `query`, or keeps the open one when it asks for the same thing (unless `fresh`). */
    open(query: Query, fresh = false): void {
      const next = JSON.stringify(query);
      if (sub && next === key && !fresh) return;
      sub?.close();
      key = next;
      feed.rows = [];
      feed.state = undefined;
      sub = env.engine.open(query, {
        rows: (rows) => ((feed.rows = rows.filter(kept)), changed()),
        patch: (ops) => ((feed.rows = applyOps(feed.rows, ops).filter(kept)), changed()),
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
