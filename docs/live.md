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

The directory reflects the reader's relays, not all of Nostr; the tab says so.

## States

`status` is what the event says. `state` is where the engine files it, from
the revision's `created_at` and the newest chat message it holds for the
coordinate (`updated`, the newer of the two), at the store clock:

- `live`: says live and `updated` is at most an hour old. NIP-53 lets clients
  treat `status=live` as ended after an hour without an update, and publishers
  often never send the final `ended` revision.
- `planned`: says planned and the clock is at most an hour past the later of
  `starts` and `updated`.
- `quiet`: says live or planned, but nothing happened for over an hour; also a
  missing or unknown status whose `ends` has not passed. Never shown as on air.
- `ended`: says ended, or a missing or unknown status after `ends`.

Order: live (most stated viewers, then newest), planned (soonest start), then
quiet and ended (newest). Chat time comes from the newest 2000 kind 1311
messages in the store, so an old activity's chat may not count. States are
recomputed whenever rows are projected; snapshots of these sources are never
cached, so a saved "live" cannot reappear after reload.

## Mutes, deletions and fields

An activity is left out when its author or its Host participant is muted, or
when the ordinary visibility rules hide it (muted words, hashtags, deletions).
Chat leaves out muted senders and deleted messages; a muted sender's message
still counts as activity for `state`.

`image`, `streaming` and `recording` are `https:` only. At most 64
participants, 8 topics and 4 streaming URLs are read; a row carries the first
streaming URL, the Host (else the author) and up to six other people.

## Chat

`Draft.live` names the coordinate; the engine publishes kind 1311 with the
activity as `a` root and the first relay it was seen on as hint, through the
ordinary signed publish and delivery path. Replies inside chat are not offered.
