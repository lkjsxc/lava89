// What a follow pack's tab may select from and send (docs/engine-proposals/2026-12-15-follow-packs.md). Only the
// exact pack row's whole `membership.people`, read for the account in use, is membership: a list window only loads
// names and faces. The selection belongs to one account and one revision of the pack and is dropped when either
// changes or the row goes, so a tick never carries over to people the reader did not see in that revision.
import type { FollowManyAction, FollowPackRow } from '../engine/follow-pack-types.ts';
import type { PersonRow } from '../engine/protocol.ts';
import { isNew } from './follow-pack-row.ts';

export type ExactPack = { readonly row: FollowPackRow; readonly people: readonly PersonRow[] };

/** The row for `address` whose membership was read for `account` ('' signed out), or nothing. */
export function exactPack(
  rows: readonly FollowPackRow[],
  address: string,
  account: string,
): ExactPack | undefined {
  const row = rows.find((r) => r.address === address);
  const m = row?.membership;
  return row && m && (m.account ?? '') === account ? { row, people: m.people } : undefined;
}

/** The members drawn: the exact membership in its order, with names and faces from the list window where it has
 * newer copies. Followed, self and muted stay the membership's, since they decide who can be selected. */
export function shownPeople(exact: ExactPack, loaded: readonly PersonRow[]): PersonRow[] {
  const live = new Map(loaded.map((r) => [r.author.pubkey, r]));
  return exact.people.map((p) => {
    const l = live.get(p.author.pubkey);
    if (!l) return p;
    const { muted: _, ...author } = l.author;
    return {
      ...p,
      about: l.about,
      followsYou: l.followsYou,
      author: p.author.muted ? { ...author, muted: true } : author,
    };
  });
}

export type Picks = ReturnType<typeof createPicks>;
export function createPicks() {
  const picked = new Set<string>(); // Bound: the pack's members (at most 500).
  let bound: string | undefined;
  return {
    /** Keeps the selection only while the same account looks at the same revision of the pack. */
    bind(exact: ExactPack | undefined, account: string): void {
      const next = exact ? `${account} ${exact.row.key}` : undefined;
      if (next !== bound) picked.clear();
      bound = next;
    },
    has: (pubkey: string): boolean => picked.has(pubkey),
    set(pubkey: string, on: boolean): void {
      on ? picked.add(pubkey) : picked.delete(pubkey);
    },
    clear: (): void => picked.clear(),
    /** Who Follow selected adds: ticked people the exact membership still offers, in the pack's order. */
    chosen: (exact: ExactPack | undefined): string[] =>
      fresh(exact)
        .map((r) => r.author.pubkey)
        .filter((p) => picked.has(p)),
  };
}

/** Who Follow new adds: members not followed yet, not the reader and not muted. */
export const fresh = (exact: ExactPack | undefined): PersonRow[] =>
  exact ? exact.people.filter(isNew) : [];

/** One signed edit for `pubkeys`, tied to the exact row's address and revision. */
export const followManyAction = (
  exact: ExactPack,
  as: string,
  pubkeys: readonly string[],
): FollowManyAction => ({
  a: 'follow.many',
  as,
  address: exact.row.address,
  revision: exact.row.key,
  pubkeys,
});
