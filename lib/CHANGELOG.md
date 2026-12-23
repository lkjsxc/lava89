# Changelog

## Purpose

Record changes to the standalone lava89lib package.

## Contents

- 0.6.0
- 0.5.0
- 0.4.0
- 0.3.0
- 0.2.1
- 0.2.0

## 0.6.0 - 2026-12-24

- Reads: `lava89lib/read` is a separate entry for pages that only read. Its
  startup files are about 314 kB gzipped. The main entry keeps its exports
  and grows by about 0.3 kB.

## 0.5.0 - 2026-12-23

- Publish: `publish(event, { timeout?, onResult? })` reports each relay as soon
  as it answers. The default wait is now 10 seconds instead of 30.
- Reads: `onEose` receives `{ complete }` and runs after `eoseTimeout` (5
  seconds by default) even if a relay stays silent. It could previously never
  run. Set `eoseTimeout: Infinity` to wait for every relay.
- Reads: the default query timeout is now 5 seconds instead of 10.
- Publish: a signer that declines or fails always gives an `Error` with code
  `signer-failed`, even when the extension rejects with a string or nothing.
- Identifiers: `lava89lib/nip19` decodes npub, note, nprofile, nevent and naddr
  and encodes npub and note, without loading the engine.
- Errors: a wrong filter, relay list, missing signer, missing Vite setting or
  use outside a browser now explains the cause and the fix.
- README: three complete, tested examples come first.

## 0.4.0 - 2026-12-22

- Reads: `queryDetailed(filters, { timeout?, maxEvents? })` returns one
  `{ url, status, cause?, reason? }` per normalized relay, so a timeout cannot
  look like a verified empty answer. `reason` is untrusted relay text for
  display only and never drives classification.
- Reads: both query methods accept `maxEvents`. A shared collection budget
  replaces the fixed 4096-event cutoff.
- Relay authentication: opt-in NIP-42 through
  `auth: { pubkey, signEvent(event, { signal }) }`. Only eligible reads and
  same-author writes refused with `auth-required:` prompt; a challenge alone
  never does. One signing call per client, with a 60-second deadline.
- Relay authentication: resolving `null` declines that normalized relay for the
  client, across reconnects and `setRelays`. Throws, rejections and invalid
  signatures report `auth-failed` and can retry on a new challenge.
- Relay authentication: the client aborts the signal when a request becomes
  obsolete, closes or fails. A canceled call keeps the signing slot until it
  settles. Up to 256 refusals are kept in memory, never in snapshots.
- Limits: optional per-client `budgets` for verification tables, reads,
  deduplication, cache, snapshots, refusals, publication, relays and pending
  requests. A rejected `setRelays` leaves live routes intact. Old IDs age out
  of live deduplication one at a time.
- A Worker `messageerror` now fails the client in the tested Chromium too;
  it ignored the `onmessageerror` property used before.
- Example: a signer consent card (Sign in, Not now, Refuse this relay), Stop
  waiting while an external signer window is open, a notice when the library
  withdraws a request, and a relay ledger explaining each status and cause.

## 0.3.0

- Adds `lava89lib/tiles` with layout helpers and TypeScript declarations
  from lava89-tiles 0.1.0. Existing Nostr imports are unchanged.

## 0.2.1

- Public methods and TypeScript types remain unchanged.
- Reuses a verified replay only when all fields, including the signature,
  match an in-memory event. Restores and publications still verify both ID and
  signature.
- Uses direct field hashing, cache filtering before expansion, and a single
  snapshot buffer while keeping the same JSON format and caps of 512 events
  and 4 MiB.
- Batches pending subscription EOSE checks. Uses backoff for transient
  subscription closures and checks silent relays, while still requiring a
  positive `OK` for success.

## 0.2.0

- Rebuilt on the current lava89 Rust/Wasm engine. Socket admission,
  cooldown, filter packing, waiting reads and publication routes use the
  shared scheduler. Explicit relay and filter semantics are unchanged.
- Compared with the published 0.1.0, direct reads skip app request pacing,
  configured sockets warm for a bounded period, and the Worker can start
  while the page compiles Wasm.
- The verifier reuses bounded public-key tables and the scheduler accepts
  already parsed frames. Valid kind-0 metadata survives a malformed
  revision in the shared cache. Named caches keep their existing
  format and retention limits.
- When the browser resumes Worker timers after suspension, the engine
  probes open relays and reconnects unresponsive sockets. Existing live
  subscriptions keep their replay and deduplication behavior and report
  EOSE once.
- Public methods, types, storage isolation and per-relay OK semantics are
  unchanged. Account routing, author shards, durable publication retries
  and app persistence remain in the lava89 application.
