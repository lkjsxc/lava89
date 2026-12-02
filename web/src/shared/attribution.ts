// Who did it, when several did (reposts, reactions, zaps, "followed by"): one name and a count, never a joined list.
// "Alice and 3 others" / 「alice ほか3人」. The named person is the most recent actor the reader follows, else the most
// recent one. The engine sends actors latest first and `others` for those it did not send; `followed` is its word
// for "the reader follows this person" (docs/engine-proposals.md).
import type { Author } from '../engine/protocol.ts';
import { t } from './i18n.ts';

export type Attribution = { readonly named: Author; readonly more: number };

/** Null for no actor. `more` counts everyone but the named one, including the `others` that were not sent. */
export function attribute(actors: readonly Author[], others = 0): Attribution | null {
  const named = actors.find((a) => a.followed) ?? actors[0];
  return named ? { named, more: Math.max(0, actors.length - 1 + others) } : null;
}

/** " and 1 other" / " and 3 others" (「 ほか1人」 / 「 ほか3人」), or nothing for one actor. */
export const moreText = (more: number): string =>
  more > 0 ? t(more === 1 ? 'ctx.other' : 'ctx.others', { n: more }) : '';
