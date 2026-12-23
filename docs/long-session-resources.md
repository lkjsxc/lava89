# Long-session resource ownership

## Purpose

Keep repeated tab changes, hidden-page returns and Worker resumes from retaining
finished storage work or detached media. Lifecycle owner: engine/cache maintainer.

## Page requests

The client maintainer checks replacement with synchronous loss callbacks.
If a Trending listener starts another watch during replacement, the newest
watch owns the request and five-second timer. The skipped listener receives
the usual local loss. Follow Care checks for shutdown again after notifying
the previous owner. Engine disposal resolves unanswered Stats requests with
`undefined` and clears their four-second timers before closing the transport.

## Storage requests

Each pending IndexedDB read owns its success and error closures together. The
request guard stays alive through the bounded await and detaches both native
handlers before releasing the Rust closures, including errors and deadlines.
Read deadlines also attempt to abort their transaction.

A one-shot callback transferred with wasm-bindgen's once_into_js can free its
captures only when invoked. Success and error are alternatives: transferring both
without an owner leaks the one that never runs. Clearing an event property alone
does not break that Rust callback's self-ownership. Bulk reads, individual public
reference reads, kv reads, count requests and cursor fallback follow the same
ownership rule.

Held public-cache membership uses compact store leases. Asking only whether an
event exists must not reconstruct its content and tags during idle maintenance.
Checkpoint construction likewise tests the compact event kind before materializing
eligible lists; ordinary held notes need no metadata checkpoint body.

## Text parsing

Plain text without a colon or hash cannot contain any supported link, Nostr
reference, hashtag or custom emoji. Return its exact text segment directly instead
of testing token prefixes for every character during repeated feed filtering.
The ordinary parser still handles every candidate token and preserves whitespace.
Detect these ASCII delimiters with a byte scan; Unicode scalar iteration is not
needed to recognize them. Noise classification can inspect that same plain body
without allocating a copy.
Author hydration parses inline quote candidates only when a Nostr URI prefix is
present; explicit event-reference tags still follow their existing path.

Query predicates normalize the event body for phrase/exclusion matching only when
one of those lists contains a term. Empty lists need no lowercased allocation;
an empty-string term still participates. Unicode lowercase, all-word text search
and the remaining rich predicates retain their existing semantics.

## Retained feed rows

Window patches preserve unchanged immutable row objects. A retained node keeps its
last effective row and date context, so updating another row does not serialize
that note body again. Held overlays are applied first; changed rows take the normal
signature and render path. Day dividers, ordering, pruning and folding still run.
Presentation invalidation clears the remembered row along with its signatures.

## Idle history polling

A completed relay page can retain an inclusive cursor that does not advance. If
constructing the next normal-history filter gives the existing filter exactly,
refilling cannot change that history. Skip its read-only feed selection in this
case. Keep notification overlays independent, preserve the missing-cursor
fallback, and compare the complete filter so query or follow changes still run.
A stalled cursor remains unknown; it does not establish history exhaustion.

## Media views

Each rendered image consumer owns the release returned by its load. Media tabs
release on replacement or close; video players remove their poster load callback
and release the off-DOM poster. Profile banners and link cards keep weak indexes
to their rendered owners and release on row replacement, pruning and disposal.
Replacement acquires the new consumer before the old one releases, preserving
an unchanged shared URL's pending request.

Note-image queues keep their existing redraw handoff. Direct images outside the
queue, including revealed quotes, have weakly indexed box owners and release on
row replacement, pruning, disposal or outer content-warning hide. Consumers
remove their own load callbacks before retirement so late delivery cannot update
a closed view or retain its former UI.

Source cancellation alone does not establish DOM collection. In the measured
Chromium lifecycle, source cleanup on a detached image can register a native
viewport listener. The views-only retirement helper first moves the image into
a private detached fragment, then releases the consumer. It performs a real
parent removal after the source disappears, including for an off-DOM poster.
If a live shared request or the existing redraw grace still needs the source,
one observer watches only src until cleanup, then disconnects and removes the
image. Its separate scope retains only the image and observer, not the caller's
release or UI; there is no global strong registry.

The retirement helper never clears a source still serving a peer. Ordinary
hidden-but-live images remain reusable; this path applies only to permanent
consumer retirement. Verify hidden-before-close, later shared completion,
final-peer cancellation and redraw grace, not only connected-view disposal.
The separate shared loader and avatar pipeline keep their existing ownership.

## Opening origins

The workspace opener keeps a keyboard-return target only while its source and
destination tabs still exist. Every layout change prunes both ends, including
pane close, reset and foreign layout replacement; disposal releases all origins.
Tab IDs are reused, so keeping a stale origin can focus an unrelated new instance
and retain an entire detached feed. Hidden live sources keep their focus target.

## Idle reader

A signed-in page that nobody touches still reads live relays. Measured on the
owner's follow load, the Worker used most of a core for four reasons, each
bounded here.

- Turn pace. A reader's command arms a 25 ms turn. For five seconds, the
  Worker batches relay replies and pending work for twice the last turn's
  cost, bounded to 25-100 ms. This limits repeated planning and output
  during scroll recovery. New commands can still advance a pending timer.
  Outside that window, relay frames, cache commits and relay information
  normally share a background turn after 250-1000 ms based on the previous
  turn's cost. A connection change or a publication's OK still gets a prompt
  turn. For 100 ms after an idle socket opens, replies can also request a
  25 ms turn without polling an empty socket. Verification keeps its 4 ms
  cadence between slices.
- Plan pace. In the background, plans asked for by timers, relay answers or
  new events are at least 2 s apart, and answers and new events of one turn
  share one plan. A command plans at once; a post's delivery change always
  plans at once.
- Slot rotation. On a relay whose subscription slots are full, an answered
  count (including a prefetched profile total), missing-account lookup,
  deletion or single-record watch can use a free slot after the usual
  1 s rest, but waits 60 s before displacing another request again.
  Live feeds and channels keep the 1 s rest. The scheduler owner should
  test notifications alongside profile and account reads on a full relay.
  A single quiet feed misses repeated swaps between answered watches.
- Outbox readers. A selected outbox reader stays admitted while selected, so a
  plan does not drop and re-admit it and fetch its relay information again.
  View hints are compared in the normalized, bounded form configuration admits.

Within one plan, readers share a weight policy per account. One [public graph](outbox.md)
of up to 12000 follow scores can survive the plan. The follow cache
shares immutable keys by verified event ID, up to 50,000 keys in 4,096 lists.
Each key has 64 ASCII bytes plus a String header. Admission evicts the oldest
lists until the new list fits. Oversized lists bypass the cache. Removing a
kind 3 also releases its cache entry. The route planner caches up to 8,192 parsed
relay lists by event ID.

Verify with a fresh profile, a public key only, the real relays and no input:
total browser CPU per minute, REQ and HTTP counts per minute from the Worker,
and a Worker CPU profile. New notes must still reach Home.

## Verification

The production-Worker regression runs with loopback assets and an empty local
store, without an account, signer or public relay:

    LAVA89_ENGINE_PKG=tmp/engine-dist node scripts/engine-idb-lifetime.mjs

It repeats 32-ID public-cache reads, aborts a real read transaction, withholds a
native success callback through a shortened test-only deadline, then checks both
native handlers and the live WASM external-reference count. The fixture waits
for production readiness and bounds its retained requests to one batch.
The ordinary engine-check gate also runs this regression.

Frontend media-lifetime tests cover pending and completed pictures, replacement,
late delivery, shared ownership and poster disposal. Existing media-source tests
preserve concurrent-load and failure behavior. Banner, direct-quote and link-card
regressions cover replacement, pruning, disposal, warning hide and same-URL peers.
Native browser controls verify both retired-owner collection and real peer decode
for immediate, off-DOM, delayed shared and redraw-grace retirement.

A constant-content browser control records row IDs, hidden/full row counts,
connected DOM, post-GC DOM/listeners and weak retired-view witnesses. Stable row
counts alone are insufficient when classification changes row shape. Inspect
strong heap retainers without weak witness or inspector paths before assigning
an owner. A quiet DOM plateau does not imply an active JS-heap plateau, and any
retained diagnostic metadata must remain bounded and separately qualified.

For session measurements, freeze the served build and fixture, use a fresh
browser profile, and keep per-minute page/Worker heap, WASM high-water memory,
DOM/listeners, timers, live object URLs, sockets/subscriptions, image requests,
storage counts and CPU separately. Warm and live event payloads must have
comparable sizes, with bounded admission-paced warm-up near the relevant cache
limit; replacing small warm notes with large live notes is legitimate byte growth.
Diagnostic histories must not grow with the workload. A WASM high-water mark need
not shrink after cleanup; continued retained reference growth across identical
settled cycles is the stronger leak signal.

A page freeze alone leaves a SharedWorker running. A sleep analogue pauses both,
drops the owned relay connection and verifies delivery after resumption. This
does not reproduce a physical Windows suspend or browser Task Manager accounting.

`sh scripts/check-session-perf.sh` exercises a loopback sign-and-publish cycle
with retained workspace tabs and a production Worker. It checks settled page
and Worker resources, open relay subscriptions and stage-specific post latency.

For visibility regressions, the transport maintainer checks the accepting socket ID
as well as the event ID. A fast loopback handshake can mask the cost of replacing
a healthy connection. `sh scripts/check-switch-cycles.sh` covers 1, 5, 20 and 50
switches, read subscription release, preserved drafts and exact relay acknowledgments.
