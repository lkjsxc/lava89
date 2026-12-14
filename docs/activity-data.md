# Activity data

## Purpose

The engine reads verified public events; the interface does not need to run a relay client.
Following Activity uses the ordinary timeline interface; reactor and reposter disclosures remain finite lists.

## Contract
`engine.activity?.watch(query, listener)` returns a release function. Query is
`{kind:'reactors', id, account?, offset?, limit?, fetch?}` or
`{kind:'following', account, offset?, limit?, cursor?, window?, fetch?}`.
The first answer is local. A pending answer is followed by a settled page with the same request ID. Release on close.
Reactor/reposter offsets and offset-based Following offsets use `next` (null at the retained end).
Following cursor pages order by descending milliseconds, then ascending target ID; `cursor:{at,key}` is an exclusive
group position. For a window request it is instead an inclusive relay time bound (key empty). The settled answer's
cursor names the next potentially saturated relay boundary. It is absent when the selectors look exhausted.
`window:{anchor,before,after,headThrough?}` uses the ordinary feed anchors (top, key, time, month/ordinal).
The answer includes `window:{atTop,cachedEnd,above,timeline}` with exact retained group counts, drawn positions,
local calendar partitions and the resolved row key for time and ordinal seeks. The adapter delivers rows before
their timeline so the rail can settle the seek against that window. It uses Home's 60-row lookahead and
800-row maximum window, stable reading keys, time rail, and fresh marker. Its relay cursor is independent of a
window's reading anchor. Cache-only windows are the default. Grouping happens across the retained store before
window/cursor selection, not separately on each relay response. Cursor clients can supply
`known:[{key,at,others,actors}]` to receive changed earlier groups in `updates`. Retained counts are not a
historical snapshot or proof of exhaustive relay coverage.

Reactor rows contain a reaction identity (including custom emoji URL) and actors with author, raw content, at (milliseconds) and count. Actors are
paged in newest-first order, grouped within the page. Following rows contain target id, most recent actor, distinct other actor count, type, time,
optional emoji and optional full note. Missing notes retain an id. Zaps require verified public payer attribution; the provider's event author is
not the actor. Reply and quote rows add optional `source`: the newest contributing followed post as a full note, under the same visibility
checks as `note` (2026-12-14; the interface draws it as a notification draws a reply).
Each serialized Following row can carry `eventContextRoot`, the newest contributing event ID, and `eventContext`,
its direct references. A repost of a reaction keeps the terminal note as the group key and displays the reaction as
the direct target. Further references retain their IDs as cut links. The rail counts groups without expanding context.

Notification rows retain their old fields and add optional `source` (full note), `sourceId` (direct act reference), and `reference` (id and optional
full note). For a reply or quote the source is the reply or quoting note. Muted, missing and untrusted targets do not reveal full content.
For a direct act on a quote post, the full source includes its first event quote. The excerpt fallback can carry that quote in `target.quote`.
Both projections use the ordinary quote resolver and existing finite reference reads.

## Bounds
Reactor opens add at most one finite kind-7 `#e` selector, limit 200. Following uses the cached public follow list (one limit-1 kind-3 lookup
when absent), at most 6000 unique authors in Home-sized 400-author chunks, and limit 200 per activity/payer selector
(at most 30 selectors per relay page, with no fixed lower date bound). Use `until` on the head and historical reads;
when any selector reaches its limit, the next bound is the newest of the saturated selectors' oldest retained timestamps.
The timestamp is inclusive; cache grouping removes overlaps. If a saturated single-second page cannot advance,
move the bound back a second. Relays can truncate results or omit events; more than a limit of events at one second
cannot be exhaustively paged by NIP-01 time alone.
While visible, a tab uses one finite relay read and one cache window at most concurrently; initial/head reads at most
once per minute, cache refresh every ten seconds, and at most four historical reads per window demand or refresh.
Historical reads occur at the cache edge or when the window reaches the saturated boundary. Hidden tabs close
their reads and stop polling. At most 120 missing target IDs from the requested window are requested per relay lookup.
Up to 24 recent hinted zap targets per open may enter the existing bounded provider
verification queue; unauthenticated payer hints are never displayed. Each phase expires after eight seconds. Shared scheduler relay coverage and
admission limits still apply. Eight concurrent lookups, eight waiters per lookup and a 32-key one-minute refresh suppression bound prevent standing
activity subscriptions. List pages are capped at 100 entries; Following windows at 800. Following groups the bounded retained store.
Notification targets reuse existing bounded reference hydration and retained-store caching.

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
