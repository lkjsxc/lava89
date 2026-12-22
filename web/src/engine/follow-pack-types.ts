import type { Author, Millis, PersonRow, Pubkey, RowKey } from './protocol.ts';

/** 38: one public NIP-51 follow pack (kind 39089) from the `follow-packs` source. The engine keeps the newest revision
 * of each address, leaves out deleted packs and packs by muted people, and parses every field; text is plain and cut. */
export type FollowPackRow = {
  readonly kind: 'followPack';
  /** The id of the pack event shown. */
  readonly key: RowKey;
  /** `39089:<pubkey>:<d>`: the `list` source's `tag` for its members. */
  readonly address: string;
  /** With up to three relays that served it; null when it cannot be encoded. */
  readonly naddr: string | null;
  readonly author: Author;
  /** The `title` tag, else `name`, else the identifier; at most 120 characters. */
  readonly title: string;
  /** At most 600 characters on one line. */
  readonly description?: string;
  /** A checked http(s) image address. */
  readonly image?: string;
  readonly at: Millis;
  /** Distinct valid member keys, at most 500. */
  readonly members: number;
  /** Exact-address queries only. Replace this snapshot atomically for each key or account change.
   * Use list windows for profile hydration only. A muted member has author.muted set. */
  readonly membership?: { readonly account: Pubkey | null; readonly people: readonly PersonRow[] };
  /** How many of them the reader already follows (with pending follows). */
  readonly followed: number;
  /** The first members, in the pack's order, for faces. */
  readonly sample: readonly Author[];
  /** The pack exceeds the 500 member or 4096 tag scan bound. */
  readonly limited: boolean;
  /** The reader wrote it. */
  readonly mine?: true;
};

/** 38: add several people to the reader's follow list in one signed edit (1 to 500 distinct keys of one pack).
 * 39: `address` and `revision` both absent adds people picked from recovered list copies (1 to 4096). */
export type FollowManyAction = {
  readonly a: 'follow.many';
  readonly as: Pubkey;
  /** The exact address and key of the pack whose membership the reader selected from. */
  readonly address?: string;
  readonly revision?: RowKey;
  readonly pubkeys: readonly Pubkey[];
};

export const isFollowPackRow = (row: { kind: string }): row is FollowPackRow =>
  row.kind === 'followPack';
