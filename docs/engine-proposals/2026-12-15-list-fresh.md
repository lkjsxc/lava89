# Fresh follow and mute edits (2026-12-15, Duet 52 item 1)

## Purpose

A follow or mute edit replaces the account's whole kind 3 or kind 10000 list
([NIP-02](https://github.com/nostr-protocol/nips/blob/master/02.md),
[NIP-51](https://github.com/nostr-protocol/nips/blob/master/51.md)). Built on a
cached copy that another device has since replaced, it silently drops that
device's change. The engine used to build on the cached list at once and asked
the relays only when no list was cached. A fast relay holding a stale copy could
then answer for everyone.

## Behaviour

- `follow`, `mute` and the Worker's prepared mute (`MutePrepared`) wait for a
  dedicated read of the account's list, as a petname edit already did
  (`channel_pending.rs`): authors = the account, one kind, limit 2 for kind 3
  and 1 for kind 10000. The read goes to every write relay the edit will be
  published to (`account_write_relays`), plus the planner's own routes for the
  author. Without the hints the planner reads only a subset (two of three in the
  test).
- The edit is built once every relay the read went to has answered it: a REQ
  sent after the edit began, then EOSE. No majority is ever enough: of three
  writers, two fast ones holding the same stale copy prove nothing while the
  third may hold the newer list.
- The read is shared with any open read of the same list, such as the account's
  own boot read. An answer to a REQ sent before the edit began is asked again
  (an in-flight one first finishes). Two pending edits of one list share the
  read: answers are asked again only once they are older than the oldest edit,
  so the older edit can use them first.
- A relay that times out on the edit's read is asked again after its retry
  delay, until the edit's deadline.
- The edit's read gets a relay slot (`network_tick.rs`, `edit_read`). On a full
  relay it may take the slot of an answered request other than a read of the
  same list (the account's own lookup is the edit's evidence), it
  skips the up to 60 s rest of a list watch rotated out earlier (the boot read
  it joined), and no other request takes its slot while the edit waits (at
  most 20 s). Without this, a relay whose slots were held by live feeds never
  received the read and the edit always timed out.
- A newer list any relay returns goes into the Store before the edit is rebuilt,
  so the edit keeps the other device's entries. A prepared mute whose base was
  replaced this way is refused with `stale-list` and signs nothing.
- An answered read with no list proves absence, so a first list can be signed
  without a cached copy.
- After 20 s with the read unanswered, the edit is refused. The failure is
  `code: not-found` with `message: list-not-fresh` when a list is cached, and
  `list-not-loaded` when none is. Invalid targets (`invalid-pubkey`,
  `invalid-mute`) are refused at once.
- No wire fields change and `PROTOCOL_VERSION` stays the same. `list-not-fresh`
  is a new `message` value under an existing code. The interface words it as
  `reason.list-not-fresh` and falls back to `error.not-found`.

- Bookmark edits (kind 10003) follow the same rules since 2026-12-24 (Duet 211).
  They used to build on the cached list at once and dropped bookmarks added on
  another device.
- Edits of one list that wait on the same read run one at a time, oldest first.
  The next waits for the signature before it, past its own deadline if need be,
  and builds on that result. Before 2026-12-24 they all became ready together,
  and all but one were refused with `list-edit-pending`. An edit begun while
  the signer is already open is still refused that way.
- A bookmark or joined-channel (kind 10005) list replaced while the signer is
  open is refused with `stale-list`, like follows, mutes and pins. Pin and
  channel edits still build on the cached list without a fresh read.

## Limits

- Every edit pays one read round trip (usually well under a second). A relay
  that is down holds the edit for the full 20 s before it is refused.
- Freshness covers the account's readable write relays and the planner's routes,
  not every relay that might hold a copy. A write-only (publish-only) relay is
  not read.
- The Worker's mute preparation (`worker_mute_edit.rs`) still reads its base
  before the engine's read. A newer copy arriving during that read refuses the
  prepared mute with `stale-list`; the Worker then prepares it once more on the
  refreshed list (`Job.retried`) before the refusal reaches the interface.
- Tests: `crates/lava89-core/tests/engine_list_fresh_test.rs` (fast stale relay
  first, slower relay holding the newer list; three writers with the newer list
  on the slow third; a read sent before the edit). Real Worker:
  `web/scripts/check-list-fresh.mjs`.
