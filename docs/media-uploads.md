# Media uploads

## Purpose

Upload destinations, failure recovery, protocol bounds and verification.

## Browser behavior

Post and thread Reply can queue a draft while files upload, including an
attachment-only draft. The mounted composer owns the wait until every
attachment succeeds. Cancel or an edit drops that intent and keeps the files.
Only a complete draft enters the outbox for signing. Failure or removal while
waiting stops the post, shows a failure and retains the remaining draft. A
failed File stays in the mounted composer. One line per reason under the files
offers Retry and, where it can help, another server (docs/design.md); choosing one
starts the upload. Retry or remove the failed file, then submit again. Successful
attachments become URLs and imeta tags when the post is sent.
Retries preserve the chosen destination when an error message is plain text;
only a reported server URL replaces it.

Post and Reply paste native files first, then image file items if the file list
is empty. A single embedded base64 raster image in HTML or a URI list also
works up to 20 MiB. Only one representation is used. A paste never retrieves
a remote, file or blob URL. Plain text stays with the browser. See
`web/tests/compose-paste.test.ts`.

Progress names discovery, signer permission, upload or deferred processing.
The sent-byte field stays zero while completion is unknown, then becomes the
original file length after a validated successful response. These endpoints do
not measure incremental transmission. A retry reads a fresh ArrayBuffer from
the retained File because the previous buffer was transferred to the Worker.

The Worker tries configured servers in order, skipping those with a fresh
required-request failure. It retries network failures, request timeouts, HTTP
408, 429 and 5xx with 500 ms and 1 second pauses. A readable Retry-After header
can lengthen a pause if the full wait fits the remaining upload deadline.
When retry opportunities run out, an implicit upload may advance to the next
configured host. An explicit destination stays fixed. Permanent refusals and
signer errors end the upload. Fallback uses the current request's evidence.
If every destination is down, the first configured server and its failure are
returned. An empty owner list returns not-found.
Settings and the composer's server menu share the same session evidence. Unknown/checking rows are muted
and show their known protocol or Not confirmed. A failure shows Not answering,
its translated upload reason and a row Retry. Success clears the failure at once.
Verdicts are never persisted or restored. Retry checks required NIP-96 discovery
or optional BUD-06 HEAD /upload; an unsupported/failed optional HEAD stays unknown.
No root GET, favicon or short health deadline decides the mark. Failed protocol
discovery preserves the known protocol; only success can replace it.
The defaults and Settings choices are blossom.primal.net, nostr.build,
nostrcheck.me and blossom.band, in that order. blossom.band is last because
it was slow or hung in real test uploads (measured 2026-12-11: one of six past
the 30-second deadline; blossom.primal.net six of six, under 3 seconds). An explicit empty owner list remains
empty in the engine. Changing a retry destination does not publish a server list.

## Location

Every upload (Post and Reply, profile pictures, Write, custom emoji) leaves out
where a photo was taken (owner Post 294140, 2026-12-16; X drops it as well).
`web/src/shared/image-location.ts` reads the fresh
buffer of each attempt: in JPEG and WebP it zeroes the EXIF GPS block in place,
so no offset moves and Orientation and every other tag stay, and drops an XMP
packet naming a latitude or longitude (WebP fixes its RIFF size and VP8X flag).
Pixels are unchanged. The composer says "No location" when a latitude or
longitude was there. PNG, HEIC and AVIF are sent as chosen: PNG would need its
chunk checksums rewritten and browsers hand pages JPEG for iPhone photos.
An edited copy from the picture editor is drawn on a canvas, which writes no
metadata at all; browsers apply Orientation when decoding, so it is upright.
The copy keeps PNG and WebP, otherwise JPEG at quality 0.92, at most 16,777,216
pixels (the iOS canvas limit). Tests: `web/tests/image-location.test.ts`,
`web/tests/compose-media-edit.test.ts`, `web/scripts/smoke-image-edit.mjs`.

## Protocol and bounds

Blossom uses PUT /upload, raw bytes and a signed kind 24242 authorization with
upload, file hash and expiration tags. Configured base paths are retained:
/blossom becomes /blossom/upload; an explicit /upload suffix is used once.
NIP-96 uses discovery, multipart POST and
kind 27235 NIP-98 auth for the exact API URL and method. The browser supplies the
multipart boundary. The known NIP-96 default goes directly through discovery;
unknown servers fall back only when Blossom is absent or its preflight fails.
Refusals, payment requirements and invalid metadata are visible failures.
A Blossom answer of `application/octet-stream` means an unknown type (BUD-02);
the file keeps the type it was sent with.

There are four concurrent Worker uploads, each at most 20 MiB. The page starts at
most four and queues the rest (`web/src/engine/upload-lane.ts`), so a draft of eight
files never meets the Worker's refusal of a fifth. An implicit
server-list lookup waits at most 15 seconds. Signers wait at most 60 seconds;
Uploads share a 30-second abort deadline for headers and response bodies,
with a 64 KiB response limit; required discovery and processing GETs also
allow 30 seconds. Discovery follows at most two documents. Deferred NIP-96
processing allows six pending checks and two extra requests for transient poll
failures. It pauses for at least one second between successful pending checks.
Once the upload is accepted, a failed poll cannot resend it or change hosts.
Retries send the original bytes and renew aging request authorization. Successful upload
headers stop automatic resubmission even if the metadata body stalls.
One monotonic 285-second Worker deadline starts when the action arrives and covers all
lookup, signer, HTTP, processing and fallback waits. Each wait is capped by the
remaining budget; expiry stops fallback and late signing replies are discarded.
The page settles lost replies after 300 seconds, leaving 15 seconds for dispatch.
View disposal releases the server-list subscription; HTTP timers and remote sockets have
settlement cleanup. Protocol 7 adds acknowledged cancellation through the existing removal/clear controls.

## Transmitted-byte progress boundary

The 2026-11-16 source/API audit keeps the existing fetch transport. Its
redirect rejection, abort deadline and streamed 64 KiB response limit remain
part of the upload contract. JavaScript fetch exposes no upload-progress
callback; counting request-stream reads measures browser consumption or
buffering, not bytes sent over the network.

XMLHttpRequest supplies upload progress but has no equivalent redirect-error
setting. A 307/308 can forward the body before responseURL becomes available.
Its buffered response also cannot preserve the current incremental body cap.
For multipart NIP-96, request-body counters include boundaries and headers,
whereas the existing sent/total fields describe only the original file.

Current phase changes, validated completion and acknowledged cancellation stay
supported. Intermediate transmitted bytes remain unavailable. This audit did
not upload data, measure large-body cancellation or change the product surface.

Primary browser contracts checked on 2026-11-16:

- https://fetch.spec.whatwg.org/#request-class
- https://xhr.spec.whatwg.org/#the-send()-method
- https://developer.chrome.com/docs/capabilities/web-apis/fetch-streaming-requests

## Evidence

The public-network sample is manual and excluded from every gate. It uses the
real engine, a small PNG, throwaway accounts, the production origin and CSP with
locally served assets, and loopback relays only. No notes or lists are published
to public relays. Before/after records and cleanup outcomes live in ignored
`tmp/upload-report.md`; machine observations are in `tmp/uploads-*.json`.

Both smoke gates run real loopback TLS media servers with real cross-origin
preflights, required auth headers, 11-second replies (beyond the old deadline),
refusals, malformed metadata, deferred processing, file retention and retry.
The focused browser check is `node web/scripts/smoke-upload.mjs --only=retry`
after the real build. It validates unchanged bytes, Retry-After, host fallback,
cancellation during backoff, one attachment and post, and polling in place. The full real smoke additionally
checks stalled headers/bodies and the upload signing deadline. All three account
signers are exercised. The ordinary smoke additionally checks the mock UI;
smoke:real checks the complete real product. Fixture ports and TLS paths are
unique per run. Public HTTP is blocked in these gates.

Queued-submit checks hold authenticated responses until Post or Reply is
pressed. They inspect the signed relay event for URLs, imeta and the reply
reference. An early refusal stops before the note signature or publish action
while a second attachment is still uploading.

Protocol references checked for this repair:

- https://www.rfc-editor.org/rfc/rfc9110.html#name-retry-after
- https://github.com/hzrd149/blossom/blob/master/buds/02.md
- https://github.com/hzrd149/blossom/blob/master/buds/06.md
- https://github.com/nostr-protocol/nips/blob/master/96.md
- https://github.com/nostr-protocol/nips/blob/master/98.md
- https://blossom.band/ (endpoints and free upload limits)
- https://nostr.build/.well-known/nostr/nip96.json
- https://blossom.primal.net/ (implemented BUDs)
- https://github.com/quentintaranpino/nostrcheck-server

## Cancellation lifetime

The original request owns one client-scoped lease. Cancellation consumes it
before aborting queued authorization, the HTTP request/body, processing polls
and signer waits. A stale completion cannot produce progress, health evidence,
fallback or a second terminal result. Reusing a request in another port creates
a separate job. Signer request identifiers keep their CSPRNG nonce across Worker
replacement. Already-open extension permission dialogs cannot be closed by the
page; their late replies are discarded. Already accepted remote blobs remain.

The loopback cancellation fixtures hold response headers/bodies and processing
polls. Their small request body does not measure cancellation midway through a
large transmitted body; that separate measurement remains outstanding.

## Media host deletion

Scoped media deletion is an additive data operation. Canonical Blossom paths
and known/configured NIP-96 origins use one bounded, verified signing and
HTTP request lane; no redirect, mirror fallback or note deletion is performed.
The own-post confirmation surface is separate.
A NIP-96 server that converts a file still names it by the hash it was sent
with (`ox`). Posts keep that hash beside `x` in imeta, and deletion uses it
unless the file's address contains `x`. Posts made before 2026-12-27 lack it.
