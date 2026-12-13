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
- `finished` gives `outcome` and `progress`. This is the only terminal update. Admission failures can start here.
- `outcome` is `completeBounded`, `partial`, `cancelled` or `failed` with `error`.
- `error` is `invalid`, `busy`, `accountUnavailable`, `restricted`, `unsupported` or `tooLarge`.
- Progress counts `eligibleRelays`, `selectedRelays`, `scheduledFilters`, `sentFilters`, `terminalFilters`, `verifiedFilters` and `omitted` eligible relays.

Apply deltas in sequence. Assemble each (relay, snapshot ID) by offset through `last`. A signed empty
list has one empty chunk, zero distinct members and no redaction. A missing cache entry or an EOSE
with no matching row gives no membership evidence. A redacted snapshot omits person-muted keys.
Only projected keys leave the Worker. Relay snapshots arrive once, after all attempts settle and the
Worker rechecks expiry and deletion. Partial coverage can include positive signed evidence.
`completeBounded` covers only the planned scope. No connected eligible reader, omitted relays,
an invalid base, or incomplete attempts make a probe partial.

## Limits and ownership

One probe per host, one owner per port and synchronous cache reads. A valid replacement cancels the
previous request on that port. Duplicate active requests do nothing. Starts are at least one second apart
per port and probes at least five seconds apart per host. A busy request never waits in a queue.
Read-only accounts can inspect. Signed-out reads fail. Saving data disables probes.

The Worker binds the port, request, generation, committed account epoch and signer authority. It
revokes work on detach, hide, account transition, signer replacement, policy change or stop. A failed
commit cannot resume old work. A revoked owner receives no further data. Discard prior results on scope
loss. The client calls `lost('unavailable')` for an unavailable transport and `lost('revoked')` on local
lifetime loss. Close on unmount. Reconnect never replays reads.

The scheduler freezes up to six connected public configured read relays by quality then URL, skipping
authentication gates and private routes. Each gets one fresh finite filter with the active author,
kind 3 and limit 1. At most two diagnostic wires borrow spare slots. Ordinary requests take priority.
There is no dial, auth job, retry or background refresh. The 15 second deadline includes verification.
EOSE closes the wire but retains the exact attempt until its admitted rows settle.

Each relay admits at most two rows. Multiple distinct valid rows mark excess. Greatest signed timestamp
wins, with the lower event ID breaking ties. Reject a malformed list as a whole. Enforce a 512 KiB event
limit, 4096 tags and 4096 distinct keys. Check the signed ID, signature, author, kind, timestamp, expiration
and author-bound event and address deletion fences. A newer canonical list does not invalidate an older
relay observation. Independent ordinary deliveries retain their normal Store and persistence effects.

Diagnostic queue entries share the global verification budget and use at most 1 MiB of charged scratch.
After verification retain only packed keys and metadata, sharing matching payloads by ID. Emit at most
128 keys per chunk and 2 MiB of serialized messages per job. Omit a whole snapshot on overflow.
There are no durable diagnostic records, automatic cache repairs or checkpoint writes.
