# Activity data

## Purpose

The engine reads verified public events; the interface does not need to run a relay client. No visible controls are introduced here.

## Contract
`engine.activity?.watch(query, listener)` returns a release function. Query is
`{kind:'reactors', id, account?, offset?, limit?, fetch?}` or
`{kind:'following', account, offset?, limit?, fetch?}`.
Set fetch on opening a view; cache-only pages are the default. The first answer is local. A pending answer is followed by a settled page with
the same request ID. Release on close, and use next (null at the end) as the next offset. Rows and offsets are a current retained-cache projection,
not a historical snapshot or proof of exhaustive relay coverage.

Reactor rows contain a reaction identity (including custom emoji URL) and actors with author, raw content, at (milliseconds) and count. Actors are
paged in newest-first order, grouped within the page. Following rows contain target id, most recent actor, distinct other actor count, type, time,
optional emoji and optional full note. Missing notes retain an id. Zaps require verified public payer attribution; the provider's event author is
not the actor.

Notification rows retain their old fields and add optional `source` (full note), `sourceId` (direct act reference), and `reference` (id and optional
full note). For a reply or quote the source is the reply or quoting note. Muted, missing and untrusted targets do not reveal full content.

## Bounds
Reactor opens add at most one finite kind-7 `#e` selector, limit 200. Following uses the cached public follow list (one limit-1 kind-3 lookup
when absent), at most 6000 unique authors in Home-sized 400-author chunks, a seven-day window, and limit 200 per activity/payer selector.
At most 120 missing target IDs are requested per lookup. Up to 24 recent hinted zap targets per open may enter the existing bounded provider
verification queue; unauthenticated payer hints are never displayed. Each phase expires after eight seconds. Shared scheduler relay coverage and
admission limits still apply. Eight concurrent lookups, eight waiters per lookup and a 32-key one-minute refresh suppression bound prevent standing
activity subscriptions. Pages are capped at 100 entries; following scans at most 6000 merged candidates. Notification targets reuse existing bounded
reference hydration and retained-store caching.

Act targets are additive: following groups expose newest-first
`actors` and aligned `acts` (null for other kinds); each reactor
member has `act` for its newest matching event. The exact IDs,
kind, direct counts, and reader-specific marks follow
[engine-acts.md](engine-acts.md). These finite results hold at most
eight pages of act IDs (800/page) for five minutes or until closed.

## Reposters
`{kind:'reposters', id, account?, offset?, limit?, fetch?}` uses the same
finite activity request. Each row has `kind:'reposters'`, `key` (author pubkey),
`author`, `at` (milliseconds), and `act: ActRef` for the newest visible direct
kind-6 or kind-16 repost by that author. The exact act ID is the action target;
its counts and reader-specific marks are independent of the enclosing event.
Rows sort by descending timestamp and event ID; mute rules match reactors.
Filtering and deduplication precede paging.

Opening with fetch adds one bounded `#e` selector for kinds 6 and 16 (limit
200, eight-second deadline, shared one-minute suppression). Subsequent pages
read the current retained store, capped at 6000 candidates and 100 rows per
page. Pending means a finite read remains outstanding, not exhaustive
coverage. A settled empty page means no matching retained evidence.
The act IDs participate in the same bounded page leases.
