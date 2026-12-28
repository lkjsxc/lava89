// The per-source evidence a mock state carries beside its relay phase, as the Worker attaches it to every state.
import type { Query, SubState } from '../protocol.ts';
import { badgeStateOf } from './badges.ts';
import { mockCustomNotices } from './custom-feeds.ts';
import { unshownOf } from './hidden.ts';
import { privateListState } from './private-lists.ts';
import { searchEvidence } from './search-terms.ts';
import { hasManySets } from './volume.ts';
import type { World } from './world.ts';
import { zapEvidenceOf } from './zaps.ts';

/** The mock's `emoji: 'many-sets'`: the reader's list names more sets than the engine reads (SubState.limited). */
const emojiState = (q: Query, world: World): Pick<SubState, 'limited'> =>
  q.source === 'emoji' && hasManySets(world) ? { limited: true } : {};

export const evidenceOf = (q: Query, world: World) => ({
  zapEvidence: zapEvidenceOf(q),
  ...searchEvidence(world, q),
  ...emojiState(q, world),
  ...mockCustomNotices(q),
  ...badgeStateOf(q),
  ...privateListState(q),
  ...unshownOf(q),
});
