# Answered pages across restarts

## Purpose

Stop a reload from downloading again the page every view already holds. Before
this, answered relay coverage lived only on in-memory requests. On every boot,
each chronological view's head asked from its newest cached second and
[cache repair](fetch-orchestrator.md) asked again for the 200 events below it.
On a reload with fast relays, all 228 distinct events re-sent were already
stored: about 360 KB of EVENT frames, two thirds of a cold start.

## Record

`network_answered.rs` keeps a ledger of answered public pages. Each record
holds a relay, the logical page filter, an optional author shard, the answered
second range from `Request::answered_range` and the page's verified received
IDs with timestamps. Only time-owning, public-kind requests without `ids` or
`search` and without DM owners are recorded, after verification drains.
Count streams (`#e` with reaction, zap or ecash kinds) are recorded in a
separate class of at most 64 records, newest first, so they never push the
views' own pages out; their answer ends at the EOSE second. A record contained
in a wider one for the same source is dropped. The ledger holds at most 96 page
records, newest first. The Worker writes it to the `kv` key
`answered-pages-v1` after the same flush's event rows commit, and restores it
at boot next to relay quality. Records older than seven days, malformed rows
and blobs over 4 MiB are ignored on restore. No migration: bad state starts
empty.

## Use

Restored records are evidence only. They never send, own a socket or count
as `has_history_answer`. Each plan checks that every received ID of a record is
still held in the store; a record with a missing row is ignored until the rows
are held again, for example after the [warm-up](cache-warm.md).

- Repair: if a held record for the same relay, filter family and shard starts
  at or below the cached boundary, no `until` repair is planned for it.
- Head: its wire `since` drops to the record's end minus one second, below the
  usual boundary minus two. The head then re-reads only what arrived after the
  earlier answer, and its own answered range adjoins the restored one.
- History: `history_boundary` adds held records matching the logical filter
  as pages, so admission applies the same signer and gap rules as to
  in-session answers.
- Tail (`network_answered_tail.rs`): a cache-resumed head owes the relay's
  older tail below its cached boundary. Held records for its exact source that
  adjoin the head's `since`, directly or in a chain, already answer part of it.
  If they reach the filter's own start, `page_exhausted` holds and no older
  page is read; otherwise `page_cursor` resumes one second below the oldest of
  them. Without such records the head owes its cached boundary as before.
  Measured: a reloaded thread no longer re-reads its 40 held replies
  (`#e kinds 1,42 until`, 43 KB per reload on the loopback probe).

- Counts (`network_answered_counts.rs`): a new count bucket on a relay whose
  held count records cover every one of its targets in a chain from second
  zero asks, at its first send, with `since` at that chain's end minus two.
  Only records of the same stream count: same kinds, authors and non-`#e`
  tags, so a held `#p` zap page never stands in for a `#e` zap bucket. A
  target never answered there, or any received reaction no longer held,
  keeps the full request. Page consumers ignore count records.

A missing, expired or unheld record restores the earlier behaviour exactly.
Nothing on disk is deleted or evicted by the ledger.
