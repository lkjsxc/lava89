# Library reader

## Purpose

The `lava89lib/read` subpath loads its own Worker assets and a `library-read`
build of the same Rust engine. The main package entry keeps the full build.
No app protocol fields change.

- `createClient` accepts relays, storage, onStorageError and read budgets.
- `ready`, `subscribe`, `query`, `setRelays` and `close` use the existing transport.
- The reader Worker accepts relay configuration, subscribe and unsubscribe.
  It has no signer, AUTH, publication or detailed query handler.
- `budgets.cacheBytes = 0` skips event retention for a memory reader.
  Named storage requires a positive cache budget. Subscription deduplication
  and the verification cache for public keys have separate limits.

## Ownership

The browser parses explicit ws and wss endpoints with URL. Core checks
the route budget before replacing any sockets. Each subscription owns
one REQ with all its filters per configured relay. Each filter requests
up to 200 stored rows. There is no automatic paging, multiplexing between
subscriptions or adaptation to a relay's filter limit. Use the full build
for relays requiring AUTH or for evidence per relay.

A live subscription reconnects after socket loss with bounded backoff.
The last unsubscribe drops the sockets. EOSE requires all current relays
to answer, or an empty relay list. CLOSED removes that wire without
crediting EOSE. The caller's timeout still applies.

Both builds use lava89-protocol to encode requests, parse frames, match
filters and verify IDs and signatures. Only an exact resident copy skips
repeat verification. Admission, deduplication, replay, snapshots and
verified restore use the shared [library budgets](2026-12-22-library-budgets.md).

## Checks

Run `sh scripts/check-lava89lib-fast.sh`. It builds and packs both entries,
checks the installed types and runs separate Vite builds. The reader test
checks the emitted Wasm and reads signed profiles and notes from a loopback
relay in Chromium and WebKit.
