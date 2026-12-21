# Changelog

## Purpose

Record changes to the standalone lava89lib package.

## Unreleased

- Allow per-client resource budgets for public verification tables, reads,
  deduplication, cache storage, publication and relay capacity.
- Both query methods accept `maxEvents`. The shared collection budget replaces
  the fixed 4096-event cutoff. Old IDs age out of live deduplication one at a time.

## Contents

- 0.2.1
- 0.2.0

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
