//! Build a view's declarative want; only the engine chooses physical REQs.
import type { Engine } from '../engine/client.ts';
import type { Query, Source } from '../engine/protocol.ts';
import { rich } from './can.ts';
import { type BarState, typesQuery } from './feed-bar.ts';
import { FILTERED } from './feed-sources.ts';
import { filterQuery } from './filter-bar.ts';

type FeedQueryState = BarState & Pick<Query, 'pubkey' | 'id' | 'ref' | 'tag' | 'relay'>;
export function feedQuery(
  kind: string,
  account: string,
  state: FeedQueryState,
  engine: Engine,
  extra: Partial<Query> = {},
): Query {
  const detail =
    kind === 'profile' && ['relays', 'zaps', 'zaps-sent', 'napplets'].includes(extra.show ?? '');
  const refinements =
    FILTERED.has(kind) && !detail
      ? filterQuery(
          {
            ...state.filter,
            // Profile Posts always includes reposts, even with old saved feed filters.
            ...(kind === 'profile' && (extra.show ?? 'posts') === 'posts'
              ? { reposts: undefined }
              : {}),
            ...(kind === 'search' ? { text: state.text } : {}),
          },
          rich(engine),
        )
      : {};
  return {
    source: kind as Source,
    account: account || undefined,
    privateLists: !!account,
    pubkey: state.pubkey,
    id: state.id,
    ref: state.ref,
    tag: state.tag,
    relay: state.relay,
    ...(kind === 'search' ? { text: '' } : {}),
    ...(kind === 'notifications' ? { types: typesQuery(state.only) } : {}),
    ...refinements,
    ...extra,
    ...(extra.has ? { has: [...new Set([...(refinements.has ?? []), ...extra.has])] } : {}),
  };
}
