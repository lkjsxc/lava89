# Long-session resource ownership

## Purpose

Keep repeated tab changes, hidden-page returns and Worker resumes from retaining
finished storage work or detached media. Lifecycle owner: engine/cache maintainer.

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

The media tab owns the release returned by its current image load. Changing
pictures or closing the tab releases that owner. Video players likewise release
their pending poster and remove the native poster when disposed.

A shared pending image remains available to another consumer after the first
view closes. The final consumer releases its request. Late load/error delivery
must not mutate a replacement or closed view. The separate avatar pipeline keeps
its existing ownership.

## Opening origins

The workspace opener keeps a keyboard-return target only while its source and
destination tabs still exist. Every layout change prunes both ends, including
pane close, reset and foreign layout replacement; disposal releases all origins.
Tab IDs are reused, so keeping a stale origin can focus an unrelated new instance
and retain an entire detached feed. Hidden live sources keep their focus target.

## Verification

The production-Worker regression runs with loopback assets and an empty local
store, without an account, signer or public relay:

    LKJSTR_ENGINE_PKG=tmp/engine-dist node scripts/engine-idb-lifetime.mjs

It repeats 32-ID public-cache reads, aborts a real read transaction, withholds a
native success callback through a shortened test-only deadline, then checks both
native handlers and the live WASM external-reference count. The fixture waits
for production readiness and bounds its retained requests to one batch.
The ordinary engine-check gate also runs this regression.

Frontend media-lifetime tests cover pending and completed pictures, replacement,
late delivery, shared ownership and poster disposal. Existing media-source tests
preserve concurrent-load and failure behavior.

For session measurements, freeze the served build and fixture, use a fresh
browser profile, and keep per-minute page/Worker heap, WASM high-water memory,
DOM/listeners, timers, live object URLs, sockets/subscriptions, image requests,
storage counts and CPU separately. Warm and live event payloads must have
comparable sizes, with bounded admission-paced warm-up near the relevant cache
limit; replacing small warm notes with large live notes is legitimate byte growth.
Diagnostic histories must not grow with the workload. A WASM high-water mark need not shrink after cleanup; continued retained
reference growth across identical settled cycles is the stronger leak signal.

A page freeze alone leaves a SharedWorker running. A sleep analogue pauses both,
drops the owned relay connection and verifies delivery after resumption. This
does not reproduce a physical Windows suspend or browser Task Manager accounting.
