# Live

## Purpose

The Live tab lists NIP-53 live activities (kind 30311) that the reader's read
relays serve, and opens one as a stream tab: playback, what it is, and its
kind 1311 chat. It is the `live` and `stream` sources; the protocol entry is
[2026-12-14-live.md](engine-proposals/2026-12-14-live.md) and the look is in
[design.md](design.md#live).

## Relay reads

Everything is client-side over the read relays; no indexer or service.

- `live`: kind 30311, limit 200, ordinary `until` paging. The store keeps one
  revision per `kind:pubkey:d` (newest, NIP-01 tie break) and drops activities
  deleted by event or address (kind 5) and expired ones (NIP-40).
- `stream`: kind 1311 `#a` the coordinate, limit 200, plus the activity's own
  address filter (`authors`, `#d`, limit 1) whatever chat page is open.

The directory, activity and chat heads stay subscribed after EOSE. Older
chat pages can fill a window even if muted authors occupy the first page.

The store indexes kind 1311 by room (`store/live_rooms.rs`), one entry per
retained message. A message's room is its one valid kind 30311 `a`
coordinate, key in lowercase: `root`-marked tags decide when present, else
every valid one; a message naming two rooms is in neither. The relay filter,
the index and new messages use that one spelling.

The directory reflects the reader's relays, not all of Nostr; the tab says so.

## States

`status` is what the event says. `state` is where the engine files it, from
the revision's `created_at` and the newest chat message it holds for the
coordinate from someone the reader does not mute, dated at most 60 seconds
ahead (`updated`, the newer of the two), at the store clock:

- `live`: says live and `updated` is at most an hour old. NIP-53 lets clients
  treat `status=live` as ended after an hour without an update, and publishers
  often never send the final `ended` revision.
- `planned`: says planned and the clock is at most an hour past the later of
  `starts` and `updated`.
- `quiet`: says live or planned, but nothing happened for over an hour; also a
  missing or unknown status whose `ends` has not passed. Never shown as on air.
- `ended`: says ended, or a missing or unknown status after `ends`.

Order: live (most stated viewers, then newest), planned (soonest start), then
quiet and ended (newest). Chat time looks at the room's newest 200 messages.
States are recomputed whenever rows are projected; snapshots of these sources
are never cached, so a saved "live" cannot reappear after reload. An open,
idle view is not woken when the hour passes; it is recomputed on its next
projection (any store change).

## Host and ownership

Only the publisher signed a 30311. A `p` tag marked Host is the publisher's
claim; NIP-53's optional proof (fifth field: the participant's signature over
SHA-256 of the coordinate) makes it the host's own word. `hostProof` says
which: `publisher` (no one else named), `proven` or `claimed`; `publisher`
carries the author when it is not the host. `own` is the publisher, or a
proven host; a claim gives the named key nothing. A repeated `p` key keeps its
first entry and role.

## Mutes, deletions and fields

An activity is left out when its publisher or the host it names (proven or
not) is muted: a claim can only hide a stream this way. The ordinary
visibility rules also apply (muted words, hashtags, deletions). A stream with
no shown activity (unknown, deleted, expired or hidden) has no chat rows. Chat
leaves out muted senders and deleted messages before the 200-row cap, so
hidden lines never take a shown line's place.

`image`, `streaming` and `recording` are `https:` without credentials when
read; a row carries them only on public hosts (the provider-fetch rule in
`zaps/url.rs`: port 443, no loopback, private, link-local or local names).
The interface admits playback again with `playbackSource`. At most 64
participants, 8 topics and 4 streaming URLs are read; a row carries the first
public streaming URL, the host and up to six other people.

## Chat

`Draft.live` names the coordinate; the engine publishes kind 1311 with the
activity as `a` root and the first relay it was seen on as hint, through the
ordinary signed publish and delivery path. Replies inside chat are not offered.

A draft is refused (`not-found`) unless the stream is shown to that account,
and checked again when the signature returns (account switch, mute, deletion
or expiry meanwhile), with a publication slot reserved before the message
enters the store. Until a relay accepts it the row says `pending` and its
storage is only reserved; if the publication ends with no relay accepting and
none serving it back, the message is removed (`live_send.rs`). A later relay
copy is an ordinary event. The interface binds a typed line to the account
and stream it was typed for and sends only as that account.
