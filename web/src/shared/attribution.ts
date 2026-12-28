// Who did it, when several did (reposts, reactions, zaps, "followed by"): one name and a count, never a joined list.
// "Alice and 3 others" / 「alice ら4人」. Japanese says everyone: 「ほか3人」 can mean three in all or three more, and
// beside the faces of all three it read as a wrong count (owner Post 435328, 2026-12-28). The named person is the
// most recent actor the reader follows, else the most recent one. The engine sends actors latest first and `others`
// for those it did not send; `followed` is its word for "the reader follows this person" (docs/engine-proposals.md).
import type { Author } from '../engine/protocol.ts';
import { getLang, t } from './i18n.ts';

export type Attribution = { readonly named: Author; readonly more: number };

/** Null for no actor. `more` counts everyone but the named one, including the `others` that were not sent. */
export function attribute(actors: readonly Author[], others = 0): Attribution | null {
  const named = actors.find((a) => a.followed) ?? actors[0];
  return named ? { named, more: Math.max(0, actors.length - 1 + others) } : null;
}

/** The number each language says: English counts the people after the named one, Japanese all of them. */
const said = (more: number): number => (getLang() === 'ja' ? more + 1 : more);

/** " and 1 other" / " and 3 others" (「 ら2人」 / 「 ら4人」), or nothing for one actor. */
export const moreText = (more: number): string =>
  more > 0 ? t(more === 1 ? 'ctx.other' : 'ctx.others', { n: said(more) }) : '';
