import type { Query, Row } from '../engine/protocol.ts';
import { mountChannelDesk } from './channel-desk.ts';
import type { Keeper } from './feed-place.ts';
import type { FeedState } from './feed-state.ts';
import { mountProfileKinds } from './profile-kinds.ts';
import type { ViewEnv } from './registry.ts';

type FeedKinds = {
  remember?(): void;
  seat(header: HTMLElement | undefined, row: Row | undefined): void;
  query(): Partial<Query>;
  dispose(): void;
};

export function mountFeedKinds(
  kind: string,
  env: ViewEnv,
  keeper: Keeper,
  state: FeedState,
  save: () => void,
  reopen: () => void,
  slot: HTMLElement,
): FeedKinds | undefined {
  if (kind === 'profile') return mountProfileKinds({ env, keeper, state, save, reopen });
  if (kind === 'channel') return mountChannelDesk({ env, slot });
}
