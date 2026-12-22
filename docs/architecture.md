# Architecture

## Purpose

How the single browser product is divided between rendering and engine work.

## Parts

| Part | Role | Browser APIs |
| --- | --- | --- |
| web/ | TypeScript rendering and window manager | DOM, engine transport |
| tiles/ | TypeScript layout tree, presentation and geometry | crypto.randomUUID |
| lava89-engine-worker | Worker host and browser effects | sockets, IndexedDB, timers, HTTP, bitmap/canvas |
| lava89-core | store, planning, windows, policy and row projection | none |
| lava89-protocol | events, signing, NIP-19, filters and messages | none |
| lkjstr-host preview binary | optional public-page metadata | native HTTP only |
| lkjstr-host push binary | opt-in push subscriptions and live public relay watches | native HTTP, WebSocket, SQLite |
| lava89-nips | independent codecs, cryptography and policy | none |
| lava89-xtask | repository checks and quiet gates | local commands |

The root Cargo.toml is a virtual workspace. There is no second Rust interface
or root HTML entry. engine/ contains only module loading and transport glue.
The Worker library retains lava89_engine as its generated asset basename so
the existing transport contract does not need to change with the crate name.

## Message flow

1. The interface sends open/window/close queries through protocol.ts.
2. wire::Session converts frontend queries to pure Engine inputs and projects
   finished rows back into the same wire protocol.
3. Visible views produce shared relay filters. Author hydration batches profiles
   and prioritizes the relays that delivered visible notes and their context. Missing profiles also use known
   verified author write routes without bypassing ordinary coalescing or cancelling configured requests.
   Missing immutable bodies of visible rows use the visible read lane after feed/control heads,
   ahead of routine account hydration. The same 50 ms buckets, relay spacing and slot limits apply.
4. Network emits owned connect/send/disconnect effects. Worker socket callbacks
   parse frames through the protocol layer and enqueue events for verification.
5. Engine::tick verifies at most 32 events per slice, with at most eight expedited
   account notification candidates and at most sixteen answers on focused or visible
   read wires; the rest keep queue order. It updates the bounded store, replans and emits row patches. Cached profiles are part of the first rows.
   A reader's command advances the next Worker turn to 25 ms and keeps relay
   follow-up at 25-100 ms for five seconds. Runnable verification yields for
   4 ms between slices. With no command, relay frames and follow-up work share
   background turns 250 ms to 1 s apart and automatic plans are at least 2 s apart
   ([idle reader](long-session-resources.md)). A settled host checks relay,
   expiry and persistence deadlines every 500 ms.
6. The Worker persists committed event batches and dispatches results by client.
   Hiding/closing views releases their wants; heartbeat expiry releases clients.
   A returning page probes its Worker and gives it time to answer before replacing the connection.
   An expired client's keyed reading window reopens with that window as its first snapshot.
7. The main thread renders finished rows without parsing events or opening relays.

Finite avatar messages run alongside rows. The core owns exact-URL scheduling and LRU plans; Worker effects fetch,
derive and persist images. The page owns live display leases and object URLs. See [avatars.md](avatars.md).

## Relay decisions

publication_plan.rs makes explicit kind-aware delivery plans; publication_discovery
fills missing inbox lists while writes proceed. Network batches new write sockets
independently of reads and resolves public notes on their first matching positive
OK. Kind-1 notes checkpoint the signed event before reporting its ID or sending.
Unsigned kind-1 events use the device wall clock at preparation. Scheduling
time still governs the signing deadline, delivery attempts and retry backoff.
A failed first checkpoint releases the action and leaves the complete draft in
the composer. The Worker keeps up
to 64 pending bodies and the last 64 settled statuses in per-account IndexedDB rows.
Retries reuse that identity with jittered backoff. The relay scheduler bounds each send and late answer window.
On the first positive OK, the delivery Worker commits the verified note and
Sent status together under the account revision and removal generation.
The note stays within the pending body budget until that commit. Known
deletion or expiry suppresses the cache write. A failed transaction retries
locally while the Worker lives. A restart before commit can still retry the
original pending event. Ordinary cache retention applies after commit.
When another Worker commits a positive OK, the waiting Worker confirms the
tentative note and stops its own sends. If the event cache lagged at startup,
the Worker recovers the verified pending body from the outbox and applies
normal store admission. Restored senders first reserve a cache write. A reader
without queue space holds the confirmed lease within the pending body limit
until a cache write can queue or deletion or expiry rules it out.
After advancing expiry, each tick queues deferred accepted notes that fit
before ordinary verification can refill the queue. A lease retains its expiry
deadline even if the Store evicts the row. Expiry or an owner deletion verified
in the same slice still cancels the note's write. The ordinary queue keeps its
20,000-lease and 64 MiB attributed-byte limits and 500-pointer batches.
A stale discard or refusal cannot overwrite an accepted receipt. A late OK
can correct a canceled request's status without restoring its unseen row.
Only a relay read counts as seeing the note there.
Later answers use bounded Stats receipts and the durable deletion-route ledger.
read_plan.rs ranks configured fallback and bounded verified NIP-65 routes by
coverage and measured first-event/EOSE quality without changing chronological
feeds. Progressive readiness does not wait for all EOSE. Route-local cursors
and inclusive cache-gap repair separate logical pages from wire envelopes.
[Public Following shards](following-shards.md) opt in to per-relay author selectors with independent page evidence.
Routing and scheduling share lazy account weights per plan;
authorless routes skip graph construction. Device refresh uses per-kind requests.
Bounds, scorecards and deferred work are in
[orchestration.md](orchestration.md) and [outbox.md](outbox.md).

Merged chronological queries share a recent preview and an admitted history
boundary for windows, refill and rail ordinals. Verified route pages can extend
history. The follow graph and distinct non-owner signers govern Home of either
owner. A silent relay leaves its range owed. See [fetch orchestration](fetch-orchestrator.md) and the separate [signer lane](signer-orchestrator.md).

## Bounds and storage

The schema-3 Worker database is lkjstr-wasm. Verified compact event bytes carry
format-tagged receipts; older or mismatched rows still pass ordinary verification.
Startup restores a bounded metadata/deletion checkpoint before the newest 2000
event rows and before opening views, then [warms](cache-warm.md) older receipted rows
into memory up to 80% of the resident ceilings. The checkpoint adds at most 4000 records
and 4 MiB of encoded bytes, including duplicates of event-store bodies.
Shared [durable GDSF](durable-cache.md) bounds disk rows and recovers required proofs.
Memory targets 16000 regular
and 4000 replaceable events and 64 MiB of managed allocation using [weighted retention](orchestration-optimizer.md).
The [compact resident store](compact-event-store.md) shares binary payloads with pending persistence.
See [cache-bootstrap.md](cache-bootstrap.md) for storage and verification bounds.

There are at most 128 views and 32 attached clients. Each visible view hydrates
up to 6000 authors. Shared profile requests chunk at 120 authors, or 60 under saturation.
Per-relay limits and deadlines bound socket work. A visible profile request may
pause another request, which resumes when a slot becomes available.

Windows accept 800 rows on either side; retainAbove caps retained history at 6000.
Visitor Global classifies a bounded slice of at most 6000 events. Signed-in feeds bypass its repeat and author limits.
See [hidden-note-visibility.md](hidden-note-visibility.md) for covered slots, expiry and missing-row evidence.
Secret keys remain inside Rust and storage except for the explicit backup action. Diagnostics contain no secret keys.

A separate disposable avatar database atomically retains at most 20 MiB of actual Blob payloads and 4096 entries.
Four raw-payload credits, two fetches per requested hostname and one codec operation bound derivation; cancelling
an uncancellable codec keeps its permit until real settlement. These limits are not browser RSS or HTTP-cache caps.

## Verification and hosting

web/ builds dist/, including the hashed real engine graph. The root quiet
release gates build that same product. web/scripts/serve.ts is the local static
preview with the production headers. The experimental lkjstr-host crate still
validates an older asset layout and is not the product preview server.
See engine.md, engine-package.md, frontend.md and hosting-needs.md.
