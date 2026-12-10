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
second range and the page's received IDs with timestamps. Only time-owning,
public-kind requests without `ids` or `search` and without DM owners are
recorded. A request is recorded at the start of the first plan after its EOSE,
before expiry and that plan's replacements can drop it, and without waiting
for the verify queue to drain: the engine stamps `page_answered_at` only when
the whole queue is empty, so on a busy start a finished read was often dropped
first and its answer lost (measured: the profile's `#e` count bucket refilled
without `since`, 35 KB, on several loopback probe revisits). A record starts as no evidence until every
received ID is held, and only verified events are held.
Count streams are `#e` buckets with reaction, zap or ecash kinds, and a
profile's totals: its followers (`#p` kind 3) and its notes (one author,
kind 1). They are recorded in a separate class of at most 64 records, newest
first, so they never push the views' own pages out; their answer ends at the
EOSE second. A later answer of the same stream that overlaps or adjoins a held
one is merged into it, so watermarked re-reads extend one record. A record
contained in a wider one for the same source is dropped. The ledger holds at most 96 page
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
  Targets are the `#e` IDs, the followed person or the author. Only records of
  the same stream count: same kinds and other selectors, so a held `#p` zap
  page never stands in for a `#e` zap bucket. A target never answered there,
  or any received event no longer held, keeps the full request. Page consumers
  ignore count records. A total stays exact (`count_complete`) when its request
  carried such a `since` and the held chain reaches it. Measured on the
  profile revisit: followers (`#p k3`, 22.6 KB) and notes (`authors k1`,
  27.6 KB) were re-read in full on every visit after the 15 s in-memory
  coverage expired.
- Finish (`network_finish.rs`): a count read whose view leaves before its
  EOSE (a quick tab or tile switch) is not closed at once. It keeps its wire
  under the background member `~prefetch:finish` until its EOSE, which then
  becomes its count record, and closes as before. It is kept only while it is
  under 4 s old, at most 8 at a time, and while the relay's slots also fit
  every read waiting there; a returning view adopts it. Measured: one in three
  loopback probe runs cut the cold `#e` bucket (132 of 202 rows) and the notes
  total, and the next profile visit re-read both in full (63 KB).

- Deletion watches (`network_deletion_merge.rs`): each arrival adds a small
  author-bound kind 5 bucket. On a full relay those buckets took turns for
  its slots for good, and each turn re-read its whole span because an empty
  answer gave no `since`. Now a deletion watch whose last EOSE delivered no
  row and left no check queued resumes from that EOSE minus 120 s, and once
  two or more buckets on a relay have answered they fold into one bucket
  (at most 120 targets) that starts from the oldest of their resume points.
  Deletion answers are not recorded as page records: they would push view
  pages out of the 96-record ledger, and a restart then re-reads those views'
  older pages (measured: 114 KB). Loopback probe, 90 s idle with nothing new:
  61-79 REQs (41-49 deletion) before, 28-40 (5 deletion) after.

A missing, expired or unheld record restores the earlier behaviour exactly.
Nothing on disk is deleted or evicted by the ledger.
