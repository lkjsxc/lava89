# Local note membership

## Purpose

Keep the verified body of a local post available through retries and reloads.

An ordinary signed note must enter the store as a new verified body or
match a resident verified copy. Expired, malformed or deleted bodies cannot
start delivery. A second draft with an identical Nostr ID cannot replace
an existing outbox entry. Only the first new local insertion reserves
persistence capacity. Socket admission activates that reservation. A later
retry of the resident copy cannot make it tentative again.

The same protected ID set feeds resident and durable retention. It includes
the bounded signed outbox (64 pending bodies, 12 MiB) and accepted entries
among its 64 most recent settled statuses for ten minutes, up to another
12 MiB of serialized bodies. Account removal
drops the corresponding holds. Deletion and expiry still win.

At startup the Worker restores verified pending bodies before opening
views. The Worker retries bodies deferred by admission pressure every
five seconds during housekeeping. Web Locks govern delivery independently. Following another writer's
canonical checkpoint recovers its pending body and releases the losing
draft. Draft admission under the cross-Worker lock applies the same rules to
the durable row it re-reads: a pending row restores its body, and a peer's
OK or discard settles as a relay answer would. A stale pending or refused
row never revives an ID this Worker saw discarded. The Worker requests missing recent accepted IDs through finite
public cache lookups, up to 32 at once. A miss retries after 2, 5, 15 and
then 60 seconds while held. A cache generation change clears the delay. A positive OK can repair the row
from the exact signed body without an echo. A late OK after refusal can
repair membership. Explicit discard suppresses recovery for that ID even if an
acceptance arrives later or the Worker restarts. Every intermediate receipt
keeps the discard marker for the lifetime of that ID in the bounded outbox.
A stale refusal cannot restore a retry body.

A relay OK confirms delivery to that destination. A served copy supplies
relay provenance. Each source, filter, time range and anchor still applies.
The Home `ownHead` flag describes only the newest countable skipped row.
A later foreign post can occupy that position above a matching own post.
