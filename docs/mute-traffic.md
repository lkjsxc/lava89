# Mute visibility and cumulative relay traffic

## Purpose

Describe how the engine edits public and private mute entries and reports cumulative relay traffic.

## Mutes (kind 10000)

The existing account-owned `mutes` source returns a `MuteRow` with
`visibility: 'public' | 'private'` (optional in the additive wire type).
Its target is the existing person, word, hashtag or thread target.
Open with private-list access to see decrypted entries; use the existing
private-list state/retry indication while entries are unavailable.

`mute {as,target,on,visibility?}` remains compatible with old callers.
`mute.edit {as,edits:[{target,on,visibility?},...]}` applies up to 64
edits to one current list and signs/publishes at most one replacement.
An omitted visibility preserves an existing member's visibility and
defaults a new member to public. Explicit visibility moves a member,
preserving its auxiliary tag fields. Moving consolidates duplicated
members; removal deletes all matching copies. Unchanged lists are not
published. Unknown tags and other entries are retained. Public entries
are tags; private entries are NIP-44 encrypted to the author. Historical
NIP-04 lists can be read and are converted only upon a private edit;
otherwise the original ciphertext is retained. If private content cannot
be decrypted safely, edits fail instead of dropping it.

Boot, reading, and migration never publish. Writes require an explicit
action, authorized signer, and current list (or established absence);
one edit is admitted per owner and eight globally. Stale-base writes
fail. The existing note hidden-reason/reveal action and direct profile
opening remain unchanged. External crypt operations for a pending edit
have context `{kind:'private-list-edit',req}`, scoped to the acting
account and action; this does not enable Messages consent.

## Traffic

The existing stats reply adds optional `traffic`:
`{startedAt,total:{bytesIn,bytesOut,eventsReceived,eventsSent},relays:[{url,...counts}]}`.
Time is Unix milliseconds. Counts are Nostr relay WebSocket UTF-8
application payload bytes (successful socket sends and received texts),
with EVENT envelopes counted separately, including duplicates. They
exclude TLS, WebSocket framing, HTTP, wallet and separate remote-signer
connections. Counts are browser/device-local, not synced to relays.

`traffic.reset` has no account parameter. It starts a new interval and
returns success only after the reset snapshot is committed. A bounded
in-memory aggregate is flushed to IndexedDB at most once per five
seconds during ordinary activity (reset can force a flush).
There are at most 512 distinct retained relay URLs plus an overflow
bucket. Abrupt Worker termination can lose the uncommitted tail;
storage failures are not network writes. No extra relay requests or
publications are made for counters.

## Check

`scripts/check-mute-traffic.sh` exercises native migration and reveal
tests, native counter round-trip/reset, and a real isolated Worker
against a loopback relay: no boot publication, one signed batched edit,
actual byte/event counts, reload and durable reset.
