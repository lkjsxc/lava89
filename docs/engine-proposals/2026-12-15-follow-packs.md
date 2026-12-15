# Follow packs (2026-12-15)

## Purpose

- `PROTOCOL_VERSION` 38 gates Follow packs after protocol 37 badges.
- `Source` adds `follow-packs` for public NIP-51 kind 39089 events.
- `Query.show` set to `following` restricts discovery to followed authors other than the reader.
- `Query.tag` set to `39089:<pubkey>:<d>` requests a single canonical address.
- `FollowPackRow` adds `kind: "followPack"`, `key` (event ID), `address`, `naddr` (nullable), `author`, `title`,
  `description?`, `image?`, `at`, `members`, `followed`, `sample` (first six authors), `limited`, and `mine?`.
- `FollowPackRow.membership?` supplies `{ account: Pubkey | null, people: readonly PersonRow[] }` on exact reads.
- The `list` source with a pack address in `tag` supports windowed member profile hydration.
- `PersonRow.author.muted` marks a muted member on both pack read paths. `PersonRow.self` identifies the reader.
- `Action` adds `{ a: "follow.many", as, address, revision, pubkeys }` for one kind 3 edit.
- The action window adds the verb `followMany` with the requested count as `target`.

## Read and selection rules

Discovery returns up to 200 eligible retained packs, newest first. It skips empty packs and muted authors.
Following reads use the full local graph including pending edits. Relay discovery is partial. Each request asks
for at most 200 events and uses at most the first 1000 committed follows for author filtering. Signed-out
following reads have no authors. No external indexer participates.

Both detail paths use the retained revision at the first d tag. A second d tag matching a relay filter
cannot supply another address's members. The identifier must be nonempty, at most 256 bytes and within the
first 4096 tags. Only public tags count, including for the author. Keep at most 500 distinct valid p keys in
signed order within that scan. Either limit can set `limited`. The generic list bound remains unchanged.
Missing, deleted and author-muted packs have no detail row. Pack rows and member windows bypass saved public
row snapshots because each depends on current reader state.

Use the exact row's entire `membership.people` for selection. Require the intended account and address.
Replace this snapshot atomically and clear old selections when the row disappears or its key or account
changes. Use the separate list window to request profiles. A partial list cannot establish membership.
Exclude self, muted and followed people from additions. Send the exact row's `address` and `key` as
`address` and `revision` with 1 to 500 distinct selected keys.

## Mutation rules

The engine checks the selection at staging, dispatch, after the fresh list read and on signature return.
It rejects stale packs, nonmembers, new self or muted additions and batches with nothing to add. Public
mutes, available decrypted private mutes and pending mutes count. An unmute must commit first.
Changing the active account keeps the original signer. Removing or replacing it cancels pending work,
including approval already requested from an extension. Re-adding the account cannot revive that request.

The engine maintainer owns the same fresh kind 3 read barrier for individual and pack edits. An edit waits
for the planned relay lookups and verification, including when a cached base exists. Missing evidence
prevents signing. The engine can establish freshness only on the queried routes. It preserves the complete
tag prefix and content of the winning list, including client tags, duplicates and existing self or muted
entries. It appends only missing keys in selection order and refuses a signature if the base changed.
