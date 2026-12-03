# Napplet discovery data

## Purpose

Ranked follow-network napplet picks for the Napplet Home discovery page.

## Contract

The visible home consumes `watchNappletPicks(engine, update, owner?)`. The
watcher only requests while visible and a reader is signed in. Account changes,
sign-out, hiding and disposal close the previous watch and invalidate late
responses. Visible refresh is every 70 seconds; the shared activity engine
coalesces concurrent fetches and reuses recent completion for 60 seconds.

Protocol 27 extends the existing finite activity query with
`{kind:"napplet-picks",account,fetch:true,limit:64}`. Picks carry a stable
canonical coordinate (immutable ID for snapshots), a verified manifest if
available, resolution, source, total distinct followed reactor count, at most
16 most recent distinct reactors, and latest reaction time in milliseconds.
Before an exact ID has been resolved the ID itself is the provisional key.
Manifests expose signed nonempty topic tags. The watcher reports loading,
partial, complete, empty or signed-out; complete means the bounded attempt
settled, not that every relay or reaction in the network was observed.
An unresolved pick has loading or unavailable resolution and cannot be
launched from an unverified manifest.

Kind 7 reactions and kind 16 generic reposts with napplet targets are
counted only for the requested account's follows. Repeated reactions by one
person, revisions of one address, and repeated relay deliveries do not add
votes. Reacted picks rank by distinct count, then last reaction time;
followed-author manifests (35129/15129) follow in publication order.
A bounded 512-entry in-memory verified revision alias cache permits old exact
IDs to converge on their current replaceable address; without evidence an
unknown exact ID cannot be attributed to a coordinate.

No parallel relay client: the existing activity planner schedules a follow
list read if needed, bounded recent reaction/catalog filters (up to 240
authors, 200 events per reaction filter, 64 catalog events), batched missing
ID reads, and replaceable-coordinate refreshes. Each stage has a 6-second
deadline; at most four stages. Named address filters combine up to eight
coordinates (a bounded author/identifier Cartesian superset); only exact
coordinates become picks. The cache projection considers at most 6,000
recent matching acts from up to 6,000 follows, returning at most 64 picks.
Counts and unavailable states therefore describe observed evidence, not a
global total. No request is made for signed-out readers. No publication or
owner keys are required.

Run `sh scripts/check-napplet-picks.sh` for TypeScript, focused tests,
production WASM and a signed two-relay loopback fixture. Hosted Rust checks
are separate. The visual home belongs to the UI slice.

Napplet cards and About publish kind 7 with the verified viewed
manifest ID, author, kind, and canonical address for replaceable manifests.
Custom emoji addresses remain distinct from the napplet address. Own reaction
state reads only the reader's kind 7, with bounded ID and address filters;
kind 5 deletions remove the exact owned reaction IDs. Cards and About share the
opt-in note Undo hold. Follow-network votes still exclude the reader's own reaction.
