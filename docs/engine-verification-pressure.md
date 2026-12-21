# Verification pressure and historical completeness

## Purpose

Keep raw relay completion separate from acquired, verified history, and preserve
an interrupted page when the bounded verification queue rejects an event.
These are engine decisions; no new visible control or wording is introduced.

## Observed boundary

A combined loopback conformance run stopped at 4608 of 5000 continuity notes.
Its page 24 expected 4638 rows after 4448; raw requests had descended to the
fixture's oldest range. That report did not capture verification-drop counters,
so its exact loss cause is not established. The preserved artifact is
`tmp/real-hour-continuity-failure.json` in the stream worktree.

A separate runner against the same frozen package returned all 5000 rows and
5000 physical IndexedDB events, with zero drops/rejections. Verification queue
peak was 3240 and maximum tick 551 ms. It ran 129.939 seconds, sampled load
8.65 at start and 6.88 at finish. Detailed fixture, requests and report are in
`tmp/continuity-debug-bmfOIq/` under the next integration tree. This demonstrates
substantial run-ahead, but does not retroactively prove the earlier loss cause.

Native tests establish the independent defect: raw EOSE allowed both automatic
refill and an explicit Window to advance while the current page was still in
the verification queue. A separately forced queue rejection could nevertheless
make that page appear exhausted. The queue holds at most 4096 events or 32 MiB.
Verification consumes at most 32 per engine tick. The Worker requests a 4 ms
timer between slices when the head can enter persistence and resident pressure
permits admission. Blocked queues use 25 ms turns for proof recovery. A settled host checks deadlines every 500 ms. Additional
pages wait for pending verification.

Pending ingress counts candidates by compact ID. A missing ID skips the
queue scan. A hit still compares every signed field, including the signature,
before sharing verification and charging relay copies. All malformed IDs
share a fallback bucket. The index holds at most 4096 keys and 16-bit counts,
separate from the 32 MiB event and copy budget. Every lane decrements its
count at removal, including rejected events and pressure controls. The last
candidate releases the key. The index grants no page or store evidence.

The engine runtime maintainer measures signature throughput and relay-to-store
drain time separately. A replay with exact copies exercises deduplication, while
distinct signed events exercise the verifier. For compiler and backend changes,
compare the production WASM's compressed size under the same build profile.

A 5,000-note kind-1 replay from `9fe85aa4` on Ryzen 9 9955HX measured
warm BIP-340 throughput of 6,075 to 9,306 checks/s in Chromium 153 and
4,708 to 6,075 in Linux WebKit 27.2 with its iPhone 15 preset. The production
WASM gzip grew by 14,516 bytes with the k256 release profile change.
With the faster backlog timer too, the median time to verify a loopback
5,000-note burst went from 13.62 to 11.89 s in Chromium and from 11.24 to
7.75 s in WebKit. Each comparison used two paired runs. IndexedDB held all
5,000 valid notes with zero queue drops.

## Canonical event IDs

Signing and verification stream the same borrowed six-field NIP-01 array
into SHA-256. The public serializer emits the same JSON bytes. The app and
library use a verdict when they already own the event, including library
restore and publication. The public verification functions still return an
owned event or the original error code and message. An ID mismatch fails
before the signature check. Only exact signed resident copies skip both.
The protocol test `borrowed_verification_test.rs` compares bytes, IDs and
verdicts against the previous JSON value representation.

## Repeated authors

Each relay ingestion engine budgets 512 KiB by default for verification.
`VerificationCache::with_byte_budget` reserves 1/64 for successful authors
and the rest for whole tables of 256 affine public points, including one
shared generator. A small budget disables caching. The 8 MiB ceiling also
bounds lookup work. This limits retained heap allocations, excluding the
fixed cache object, allocator overhead and temporary arithmetic scratch.
Accounts and signature acceptance are independent of cache capacity.

Six successful checks qualify an author. A candidate must lead the least
popular table by two checks to replace it. Counts halve after the larger of
256 checks or six per available author table. One-off authors can displace
other candidates without evicting hot tables. Tables are built synchronously
on demand and released at Worker teardown.

The ordinary verifier checks a new author. On a table hit, k256 parses the
signature and an eight-tooth fixed-base comb calculates both public scalar
products with 32 shared doublings. The nonce point must have the signed x
coordinate, even y and be finite. Incoming events still run the canonical
NIP-01 ID check. Signing continues to use k256's secret-key implementation.

On 4 December 2026, fresh Chromium 158 Workers verified 36 paired feeds of
320 distinct events with 38-45 authors per feed. Median paired speedups were
1.31x with all signatures valid and 1.27x with 29 invalid events per feed.
Median feed times were 42.80 to 33.55 ms and 39.95 to 31.50 ms. Cold first
verification took 1.30 to 1.40 ms. Production Wasm grew 6,273 gzip bytes.
Median loopback Worker startup was 31.4 to 31.9 ms. These measurements
cover protocol verification and startup; phone and relay-to-paint timing remain open.

Run `sh scripts/check-verify-design.sh` for the cold and promoted BIP-340
vectors, cache churn, 14 wire verdicts and a native 320-event timing.

## State and release rules

`advance_history` and `refill_history` now wait while verification remains.
Source exhaustion also stays unknown until the backlog drains. This prevents
fast EOSE responses from driving historical acquisition ahead of verification.
Other live traffic can delay history while it drains; the queue bound is fixed.

An accepted active-relay event rejected by that bound calls
`Network::verification_dropped`. Every member of its physical envelope loses
page-completion evidence: `page_eose`, `eose` and `complete` become false;
`received` and `oldest` clear. The existing `filter` and `page_filter` remain.
The wire closes, so a late EOSE cannot acknowledge the interrupted page.

`Request.verification_retry` is one boolean on each existing bounded request.
It delays retransmission until the backlog drains, with a 1-second retry delay
that doubles up to 60 seconds on repeated pressure. It propagates when an
unfinished route is cloned for an advancing logical cursor. Both ordinary
scheduling and finite multi-filter batching respect this delay.

A new send clears that scheduling flag; existing incomplete-page fields then
track the in-flight retry. Its raw EOSE still cannot advance the view before
verification finishes. Hiding the last view, removing its route or revoking its
applicable read permission releases the request and its retry state. There is
no independent retry registry or timer that outlives the request.

This replay applies to an accepted event associated with an active relay
request. It is not proof that every relay retains every event or that every
backdated live note will be replayed by a finite relay response. The public
hour's two coverage candidates and limited relay scope remain in
[the hour audit](engine-performance-hour.md).

## Regression evidence

`engine_verification_history_test.rs` covers automatic refill, explicit Window,
unverified short-tail exhaustion, and a rejected event followed by a fresh
successful replay of the original span. Auxiliary profile/count lookups receive
EOSE in the fixture; diagnostics select the latest actual snapshot.

`engine_verification_replay_test.rs` covers timestamp ties, a stale old-wire
EOSE, partial acceptance before pressure, replay duplicates and the next inclusive
historical boundary. Recovery yields all 201 expected unique rows. It also
checks that closing the final view or removing the route releases retry work.

The final controlled before run disables only the new verification guards and
drop handler, restores source in a `finally` block, and fails. The exact restored
source passes all five focused tests. Logs are
`tmp/real-hour-verification-history-before.log` and
`tmp/real-hour-verification-history-after.log` in the stream worktree. Required
combined gates remain recorded separately by the landing verification ledger.
