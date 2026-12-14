// The per-source evidence a mock state carries beside its relay phase, as the Worker attaches it to every state.
import type { Query } from '../protocol.ts';
import { badgeStateOf } from './badges.ts';
import { unshownOf } from './hidden.ts';
import { privateListState } from './private-lists.ts';
import { zapEvidenceOf } from './zaps.ts';

export const evidenceOf = (q: Query) => ({
  zapEvidence: zapEvidenceOf(q),
  ...badgeStateOf(q),
  ...privateListState(q),
  ...unshownOf(q),
});
