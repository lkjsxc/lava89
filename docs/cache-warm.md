# Startup cache warm-up

## Purpose

Make the durable event cache answer reads after startup, not only the newest
slice. Boot restores the metadata checkpoint, read contexts and the newest 2000
event rows before views open ([cache bootstrap](cache-bootstrap.md)). The disk
can hold up to 20000 rows ([durable GDSF](durable-cache.md)), and views query
only resident rows; disk reads outside that slice were exact-ID only. A profile
or thread already on disk therefore waited for relays after a restart.

## Behaviour

After boot replays the queued view opens, `worker_cache_warm.rs` pages older
rows from the `created_at` index, newest first, 250 rows per page with 100 ms
between pages, starting 400 ms after boot. Each page goes through
`Engine::restore_cache_warm`:

- Only rows with a matching verification receipt are admitted. Unreceipted or
  malformed rows stay on disk for the existing exact-ID path, so the warm-up
  never queues signature checks.
- Restored rows are not persistence writes; nothing on disk changes.
- Deletion fences and revision order apply exactly as for the boot slice.
- It stops when the disk is exhausted, the host stops or its database changes,
  or `Store::warm_room` reaches zero: 80% of the regular count and managed-byte
  ceilings. That is below the 95% pressure target, so warm rows never displace
  live working data or start an eviction epoch.

The first page reads inclusively at the boot slice's oldest second, whose ties
the bounded boot read may have cut; resident rows are skipped. A page made of a
single second continues strictly before it.

History completeness (`cached_history_complete`) is unchanged; a warm row is
local evidence, not relay coverage.

## Measurement (2026-12-08)

Loopback probe, signed-in reader with 150 follows on two relays, Home plus a
profile and a thread tile. Before is `9e71dbe62`. Headless Chromium on this workspace;
one run per arm.
Probe scripts and receipts live in the crew report, not this repository.

| Scenario | Before | Warm-up |
| --- | ---: | ---: |
| Restart, 2685 rows on disk, 3 s relays: revisited profile notes | 7870 ms | 122 ms |
| Restart, about 10000 rows on disk, 3 s relays: revisited profile notes | 7599 ms | 82 ms |
| Same restart: Home first named rows | 187 ms | 125 ms |
| Same restart: Worker CPU in the first 4 s / next 11 s | 790 / 1610 ms | 1930 / 1490 ms |

The thread survived in both arms because its read context is checkpointed.
The warm-up costs about one extra Worker CPU second once per restart on a
10000-row store; Home paint did not regress.

## Remaining losses

Measured on the same probe with 120 ms relays:

- A reload or restart re-downloads every view's newest page (`until` repair at
  the newest cached second, limit 200) from every read relay, because answered
  relay coverage lives only in memory. 228 of 228 distinct events re-sent on
  reload were already stored: about 360 KB of EVENT frames, two thirds of a cold
  start. Home and thread repairs were 61% of those bytes. Persisting answered
  page evidence is step 3 of [fetch orchestration](fetch-orchestrator.md).
- Count subscriptions for visible notes restart without `since` on reload (27%
  of reload bytes) and are re-issued whenever the visible ID set changes: 182
  REQs and about 52 KB per minute with a new Home note every five seconds.
- The reader's own follow list is fetched again from each relay on every boot.

Project lesson (engine/cache maintainer): measure cache work against the disk
the owner actually has. A fixture that fits inside the boot slice cannot show
that most of the durable cache is unreachable.
