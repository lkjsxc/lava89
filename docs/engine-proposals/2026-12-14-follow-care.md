# Follow care recovery (2026-12-14, protocol 33)

## Purpose

Inspect the active account's signed kind-3 lists. A relay can still hold an older list after this device
has replaced it. Evidence therefore follows each delivery through verification before the Store picks
its canonical event. A successful sample says nothing about other revisions or other relays.

## Transport

- `PROTOCOL_VERSION` 33 adds finite recovery reads. The client accepts these only on a ready direct Worker connection.
- `ready.indirect?` marks a local BroadcastChannel connection. The bridge excludes these inputs and outputs in both directions.
- `Engine.followCare?.start(query, receive, lost)` returns an idempotent close function for that request.
- `follow-care.start` takes `req` and `query`. Use a fresh nonempty ID of at most 64 UTF-8 bytes on this port.
- `follow-care.cancel` takes just `req`. It closes only that port's current matching request.
- `follow-care.state` delivers `req`, `generation`, `accountEpoch`, `sequence`, `asOfMs` and `update` directly to the owner.
- `query.kind = recovery` takes `mode` of `cacheOnly` or `probe`. Only an explicit probe sends relay requests.
- `query.kind = dormancy` takes `mode`, `offset`, `count` and `expectedBase`. It fails with `unsupported`.
- `query.kind = history` takes `mode` of `inspect`, `captureLocal` or `probeAndCaptureLocal`, plus `offset` and `count`. It fails with `unsupported`.

The Worker supplies the committed account and relay policy. There is no account, URL, filter, write,
signing, restore or import parameter. The TS mirror is in `web/src/engine/follow-care-types.ts`.
IDs and public keys use lowercase hex. Time fields end in `S` for seconds or `Ms` for milliseconds.
Treat both monotonic counters `generation` and `accountEpoch` as decimal strings. Sequence starts at
zero per request. The Worker fixes `asOfMs` on admission. All tagged objects use `kind`.

## Updates

- `started` gives `account`, `cohortBase` and `planned` progress before any chunks.
- `cohortBase` is `held` with `id` and `createdAtS`, `notRetained`, or `rejected` with `reason`.
- `recoveryChunk` gives `relay`, `snapshot`, `offset`, `members` and `last`. A null relay denotes the cache.
- `snapshot` gives `id`, `createdAtS`, `distinctMembers` before redaction, `redacted` and `evidence`.
- `evidence` is `canonicalCache` or `verifiedRelay` with `receivedAtMs`.
- `relayProgress` gives `observation` with a configured `relay`, `status`, nullable `snapshot` ID and `verifiedCount`.
- `status` is `queued`, `sent`, `verifying`, `eoseVerified`, `eoseNoMatching` or `partial` with `reason`.
- `reason` is `timeout`, `capacity`, `closed`, `rateLimited`, `malformed`, `invalidSignature`, `deletedOrExpired`, `oversize`, `queueLoss`,
  `excessRows` or `policyChanged`.
- `finished` gives `outcome` and `progress`. This ends data delivery. Admission failures can start here.
- `revoked` is a control-only update. It can interrupt work or follow a completed read. It carries no evidence.
- `outcome` is `completeBounded`, `partial`, `cancelled` or `failed` with `error`.
- `error` is `invalid`, `busy`, `accountUnavailable`, `restricted`, `unsupported` or `tooLarge`.
- Progress counts `eligibleRelays`, `selectedRelays`, `outsideRelays`,
  `scheduledFilters`, `sentFilters`, `terminalFilters`, `verifiedFilters` and `omitted` eligible relays.

Apply deltas in sequence. Assemble each (relay, snapshot ID) by offset through `last`. A signed empty
list has one empty chunk, zero distinct members and no redaction. A missing cache entry or an EOSE
with no matching row gives no membership evidence. A redacted snapshot omits person-muted keys.
Only projected keys leave the Worker. Relay snapshots arrive once, after all attempts settle and the
Worker rechecks expiry and deletion. Partial coverage can include positive signed evidence.
`completeBounded` covers only the planned scope. No connected eligible relay, omitted relays,
an invalid base, or incomplete attempts make a probe partial.

## Limits and ownership

One probe per host, one owner per port and synchronous cache reads. A valid replacement cancels the
previous request on that port. Duplicate active requests do nothing. Starts are at least one second apart
per port and probes at least five seconds apart per host. A busy request never waits in a queue.
Read-only accounts can inspect. Signed-out reads fail. Saving data disables probes.

The Worker binds the port, request, generation, committed account epoch and signer authority.
Account transition admission revokes even if the public key stays the same or the commit fails.
Changes to mute policy, configured read permissions, public route gates or save-data policy also
revoke the scope. A failed commit cannot resume a read or advance the committed epoch.

After `completeBounded` or `partial`, the owner may retain evidence until close, replacement or
scope loss. The Worker keeps at most one control envelope and policy digest per attached port.
This needs no probe, evidence buffer, new timer or relay subscription. A still-attached owner
receives one `revoked` at the next sequence for the original generation and epoch. No data follows.
Detach and stop release silently. Explicit close after completion releases the scope silently.
A failed or cancelled request retains no evidence rights.

The scope also keeps the compared base's ID, timestamp and expiration, and the stamps of every distinct
verified relay copy (at most two per relay, forty per probe), not only each relay's displayed winner. Each
stamp is rechecked on its own, so a deleted or expired winner cannot hide a copy beside it.
Deletion or expiry of that base revokes the scope, during the probe or after it. So does learning that an asked relay
outside the settings is private, or the reader switching it off.
A newer canonical list does not, because edits build on it. While a probe or scope holds a stamp that is
newer than the account's Store list, ties it with another ID, or the Store holds none, a kind-3 edit of that
account is refused when built and when its signature returns (`follow-list-newer`). The copy is never
installed. The fence ends with the scope.

The client consumes the control, forgets the request and calls `lost('revoked')` once. Discard all
evidence and incomplete chunks on loss, failure, cancellation or close. Hide, page exit, replacement,
account switch and reconnect also invalidate the local request. Late messages cannot reopen it.
Close on unmount even after completion. An unavailable transport calls `lost('unavailable')`.
Another owner's start on the same port calls `lost('replaced')`. That owner waits and never reclaims.
Reconnect never replays reads.

## Probe coverage

At admission, count each URL in the union of configured read settings and resident relay transports
once. The following aggregate fields appear in both `planned` and `progress`. Cache reads skip the
census and report zeros. Skipped routes expose no names.

- `skipped.unconfigured` counts resident transports outside the configured set that cannot be asked.
- `skipped.disabled` counts configured routes with reading switched off.
- `skipped.blocked` counts remaining routes without public read permission, including private and authentication gates.
- `skipped.offline` counts remaining routes without an online reader, including deferred routes.
- `eligibleRelays` counts the remaining connected, public, configured readers and the public relays outside the settings, open or dialed.
- `outsideRelays` counts those outside the settings among the eligible. `observation.outside` marks one in its answer.
- `selectedRelays` counts the first twenty at most: configured readers first, then the others, each by quality then URL.
  `omitted` counts other eligible routes. A relay the reader switched off is never asked.
- `scheduledFilters` counts planned attempts. A reserved slot remains `queued` until the socket accepts the send.
- `sentFilters` counts an exact REQ once when the open WebSocket's send succeeds. It implies no relay receipt.
- `terminalFilters` counts settled attempts at final reporting, including failed sends and unsent capacity losses.
- `verifiedFilters` counts attempts with a verified snapshot retained for output.

A lost list often survives only on a relay the reader does not use, so relays already open for other people's notes are
asked too. Leaving Home closes most of those, so a press also dials up to twelve closed ones: the default relays first,
since a wiped list names nobody, then the relays most people in the held list write to. Each gets one connection attempt
of at most six seconds, and the connection is dropped when the press ends.

Each selected relay gets one fresh finite filter with the active author,
kind 3 and limit 1. At most six diagnostic wires are open at once, one on a relay.
Each may be one more than the four reads lava89 keeps on a relay, since live reads fill those and never finish. A relay
that allows fewer than four, or has refused one, gives only a spare slot, and ordinary requests take it back.
There is no auth job, retry or background refresh. The 15 second deadline includes verification.
EOSE closes the wire but retains the exact attempt until its admitted rows settle.

Each relay admits at most two rows. Multiple distinct valid rows mark excess. Greatest signed timestamp
wins, with the lower event ID breaking ties. Reject a malformed list as a whole. Enforce a 512 KiB event
limit, 4096 tags and 4096 distinct keys. Check the signed ID, signature, author, kind, timestamp, expiration
and author-bound event and address deletion fences. A newer canonical list does not invalidate an older
relay observation. Independent ordinary deliveries retain their normal Store and persistence effects.

Diagnostic queue entries share the global verification budget and use at most 1 MiB of charged scratch.
After verification retain only packed keys and metadata, sharing matching payloads by ID. Emit at most
128 keys per chunk and 6 MiB of serialized messages per job. Omit a whole snapshot on overflow.
There are no durable diagnostic records, automatic cache repairs or checkpoint writes.
