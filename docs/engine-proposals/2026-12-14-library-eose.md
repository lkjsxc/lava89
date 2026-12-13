# Library subscription completion

## Purpose

After each network tick, a library subscription is ready for its first EOSE
when no current request containing its ID has an unanswered page. An empty
request set therefore completes immediately. An unsent or disconnected
request with an unanswered page still blocks its owners.

The library checks current membership in at most one request traversal.
Only subscriptions still awaiting EOSE can enter the temporary set, so
it borrows at most 32 IDs. The pass stops once every pending subscription
is blocked. A settled turn skips requests entirely for this check.
Rebuilding from current pages avoids keeping a second membership index
in sync across reconnects, relay changes and unsubscribe.

Callbacks keep subscription ID order, after events and before publication
results. The subscription retains its completion flag through replay.
The scheduler and the relay and client protocols are unchanged.

## Verification

The library maintainer can check these invariants with
`cargo test --locked -p lava89-core --lib engine::network::library::tests`.
Compare both completion and full tick time when profiling. The scheduler
still runs on settled turns.
