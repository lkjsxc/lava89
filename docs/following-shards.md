# Public Following relay shards

## Purpose

The opt-in `following-shards` Rust feature applies to public Home and TheirHome
timelines, including followed articles and ordinary historical pages. Set
`LAVA89_FOLLOWING_SHARDS=1` for a packaged Worker build. The default build
uses the existing whole-filter plan. Explicit relay selection and private
membership use their existing paths.

## Demand and evidence

The Worker derives public Following intent from the existing view and read
anchor. Its selected row span supplies both author hydration and exact-event
or address quote dependencies. Nearby outbox discovery reuses the same author
set. Each owner releases that demand when hidden or closed. The shared request
planner still combines compatible filters and uses the most urgent live owner.
Author metadata, exact event IDs and replaceable addresses keep their own
freshness, eligibility, deduplication, and verification.

The existing scheduler uses focus and visibility for urgency. Shared owners
describe dependency fanout. The existing retention model observes actual row
access, aged reuse, estimated recovery time, and resource cost. These inputs
can inform estimates of time saved. They provide no evidence of freshness,
provenance, coverage, durability, or permission. This slice uses the existing
thresholds and adds no new durable admission or eviction decisions.

## Routing

At most six admitted outbox relays get the authors whose verified kind-10002
lists advertise them for writing. The selector aims for two advertised routes
per author where the budget permits. Verified public deliveries in the resident
store can break ties between signed routes. The tie break samples at most eight
matching events from the author's newest 32 index entries and ignores event
timestamps outside the last seven days. A new plan can use one author's
existing second slot to try a date-rotated signed alternate when at least
three admitted routes exist. The two assignments per author and six routes
per page still apply. The trial uses no hit-rate weight. Up to two configured
readers carry unknown or uncovered authors and hedge a stalled, failed or
changed shard.
A short verified first page can send an author to fallback if every assigned
outbox answered without that author.
These budgets are per logical page. Transports still share the device socket
budget and the scheduler applies each relay's subscription, filter and page
limits. Identical wants in connected tabs share the same set of shards.

The logical page still defines merged chronology. Each relay request sends its
own author selector and tracks its wire generation, inclusive time frontier
and verified EOSE. A healthy shard advances at its own frontier. A pending
shard retains its original span when the logical page moves. A newly selected
recovery relay can reopen that span. Cache hits show immediately and a finite
repair keeps the earlier portion of the same shard eligible. Sharded pages
backfill on visible window demand to avoid speculatively opening another set
of relay requests. The final owner releases the requests and their state.

An outbox list is routing evidence. A short page on one relay proves only what
that relay returned for that selector. A relay can hold unique events outside
an author's listed routes or be unreachable, so the fixture's exact recall
does not establish complete public recall. Device-wide two-cover, reconciliation
and live public comparison are outside this slice.

Run `sh scripts/check-following-shards.sh` under the quiet and browser locks.
It compares the actual native frames from a signed 32-relay/300-author fixture
and runs both Worker builds against signed asymmetric loopback relays. The
reports in `tmp/following-shards/` include wire selectors, response bytes,
verified chronology, incomplete-peer recovery and visible Home timing.
The fixture staggers the socket upgrade behind NIP-11 and releases warm
relay replies after the first committed Home row paints. Both builds traverse
the same 47 cold rows and recover the missing oldest note on warm backfill.
