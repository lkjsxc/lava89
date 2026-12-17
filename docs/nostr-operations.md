# Nostr operations

## Purpose

The canonical app origin is https://lava89.lkjsxc.com. The dedicated app
account is `npub1zc9h6q5tn8hj2v97suvdq09shehegj0mwn26art0pxsxp33sfzcs8m6k5w`.
The operational queue and listener are host tools outside the browser app.

## Verified releases

The canonical ship holds its existing lock through activation and host
verification. It then writes `verified_at` into the retained summary and
enqueues the exact receipt: revision, archive, served index, host release
IDs, ship time and host receipts. This also runs with `LKJSTR_SHIP_NOTIFY=0`.
A queue write failure after verification reports `SHIPPED` with a queue
error, and copies the small receipts to
`$LKJSTR_SHIP_STATE_DIR/lkjstr-ship-evidence/ship-RUN/`, because ship
worktrees are removed later. Recover from the path in the error; nothing is
rebuilt or deployed again:

```sh
node scripts/nostr-presence.mjs enqueue /absolute/path/to/ship-RUN
node scripts/nostr-presence.mjs releases
node scripts/nostr-presence.mjs served HOST_RELEASE_ID ARCHIVE_SHA256
node scripts/nostr-presence.mjs ready
node scripts/nostr-presence.mjs packet REVISION
```

A run retained before the hook has no `verified_at`; give its verification
time as a final `enqueue` argument. A summary that has the field refuses one.

The state directory is `~/.local/state/lkjstr-nostr`. For a custom
`LKJSTR_SHIP_STATE_DIR`, use its `lkjstr-nostr` child. Preserve the private
state directory and database together, including SQLite's WAL, across
checkouts. The first receipt for a source revision stays bound to its
announcement. Every verified host deployment, including a later ship of the
same revision, keeps its own receipt, and `served` matches the host release
ID and archive exactly. The crew watcher reads the host's own status, so a
lost enqueue cannot hide itself, and alarms lead once when a served release
has no matching receipt after 30 minutes.

## Store maintenance

`releases`, `ready`, `packet`, `inspect` and `served` open the store
read-only and never create or migrate it; a missing store or table is an
error. `enqueue` (and the ship hook), `stage`, `publish`, `listen`,
`ack-feedback` and `account` (except `account show`) are writers and create
missing tables, so a schema change starts at the first writer of the new
code. The first `account` writer converts the first `account_events` schema
in one transaction: every signed event keeps its exact bytes, base and
delivery time, its receipts become one attempt, and the newest possibly sent
edit of each kind becomes the high-water revision. An exact preflight or
readback echo counts as delivery even where that schema cleared
`delivered_at`, and no row with any sign of a send is voided. Back up
before it runs. `account` writers hold their per-kind lock files in
`account-locks/` beside the store; never delete them while a writer may run.

Before a change that adds tables or converts rows, exclude every writer,
not only the scheduled ones: comment out the registered cron jobs, make
`lkjstr-ship.lock` unopenable so that no ship can start, and remove search
permission from the state directory until its open descriptors drain.
Then back up with SQLite's online backup API from one read-only connection
inside one read transaction, and compare integrity, the full schema and the
row digests of every table between the backup and that same snapshot. A
copy of `presence.sqlite3` alone is not a backup while a WAL exists, and
equal row counts do not show equal rows.

Roll back code first and keep the store. A state restore first moves the
store with its WAL and SHM aside together. It refuses while the moved
store holds anything written after the backup that the restore does not
mean to undo: a signed event, a send attempt or readback, a feedback
acknowledgement or a later receipt. Carry those rows into the restored
copy or keep the current store. Never sign again to replace a lost event.

## Notes

Each staged or delivered note records the source it describes: everything
reachable from its release, or only the commits after `since` for an earlier
note that described less. `ready` names `next`, the newest verified release
when it has no note of its own and undescribed source in its history, and
lists every release still holding undescribed source. It also lists
approved notes that can send or retry; there is no rolling limit.

`packet REVISION` lists every queued deployment in that release's history
with undescribed commits, oldest first, including omissions older than the
last delivered note. A later note never hides an earlier omission. The
packet also names that last delivered note, all recorded coverage, the
`batch` of other unannounced releases and its own `sha256`. Use the packet
and the exact source changes to give Neon the facts. Claude either checks
Neon's EN and optional JA text against every gap or writes the fallback.
Store one UTF-8 draft JSON object with these keys:

- `release` is the packet's revision and `batch` is the packet's `batch`,
  in the same order.
- `source` is `neon` or `claude`. `en` is the reviewed English and `ja` is
  optional reviewed Japanese. Use prose without links. The tool appends the
  canonical app URL to the one combined kind-1 event. Keep any intended
  line breaks within the reviewed strings.
- `evidence` is a local artifact reference for the writing turn.

Review JSON has `reviewer: "claude"`, `verdict: "approved"`, `draft_sha256`
(from `sha256sum draft.json`), `packet_sha256` (the packet's `sha256`),
`evidence` and `nip89` (`"unchanged"` or `"reviewed"`). `stage` recomputes
the packet and refuses a stale review, a batch that differs, or a release with
nothing left to announce. A staged note then describes all of its release's
history. A ship that arrives after approval does not change the approved note;
it waits for the next one. The packet identifies the current handler and route
contract. When handled kinds or routes change, verify the shipped paths, review
the kind-31990 update at the current `d=lava89` address, and retain that
decision in the review evidence. Kind 30023 publication needs its own reviewed
decision. The [NIP-89 handler format](https://github.com/nostr-protocol/nips/blob/master/89.md)
defines the application address and path tags.

```sh
node scripts/nostr-presence.mjs stage draft.json review.json
node scripts/nostr-presence.mjs inspect REVISION
node scripts/nostr-presence.mjs publish REVISION
```

`publish` is an explicit operator action. It signs once using the isolated
crew signer input, persists the signed event and marks its send before the
publish request. The signer takes the store and the release revision, not a
record or free text: it reads the staged row itself inside the claim
transaction and signs only the text it derives from the approved draft, for
the release that draft names, within ten minutes of now, and refuses
key-like text. A retry reuses the original signed event. Before repeating
an ambiguous send, the worker checks for the exact event on the configured
relays. It retains per-relay outcomes and the original signed bytes. An exact
event echoed by at least one relay establishes delivery, and a delivered note
is never sent again. `inspect` shows raw receipts and coverage.

## Account events

Nobody signs in to the app account by hand (owner, 2026-12-14). Profile
fields, follows and notices that are not release notes go through the same
isolated signer by `account` commands; see
[nostr-account.md](nostr-account.md).

## Feedback

`node scripts/nostr-presence.mjs listen` performs a bounded read and writes
`feedback.json` in the state directory. After a frozen root install, schedule
it every three hours in the existing user crontab. Substitute the absolute path
to the maintained checkout.

```cron
17 */3 * * * /usr/bin/timeout 100s /usr/local/bin/node /path/to/lava89/scripts/nostr-presence.mjs listen 2>&1 | /usr/bin/logger -t lava89-nostr-listener
```

It uses structured relay filters and searches for the name, npub, hex and canonical host only on relays that
advertise NIP-50 in NIP-11. [NIP-11](https://github.com/nostr-protocol/nips/blob/master/11.md) and
[NIP-50](https://github.com/nostr-protocol/nips/blob/master/50.md) define the exchange. The listener checks exact matches and event signatures
locally. Feedback reads accept WebSocket messages up to 128 KiB for long
articles. A single event cannot be split across search pages. Larger messages
produce `frame-too-large` and hold the cursor. Publication and account
exchanges retain their 64 KiB limit.

On relay.ditto.pub, `search-npub` and `search-hex` report
`coverage: "p-tag-only"`. Both full identifiers returned the same 60 events
as a request without search, and shorter prefixes missed known literal
matches (2026-12-18 JST). Check both controls before changing page sizes.
These lanes request the app's `#p` tag and share a read with each other or
`app-tag` only for identical time bounds. Completion covers tagged mentions
only. Other search relays still receive both full identifiers. Untagged
mentions unique to Ditto can be missed.

Each relay/filter starts with six hours of history and retains a 48-hour
lookback bound with ten minutes of overlap. Timeouts, saturated pages and
refusals are recorded. Only a clean unsaturated result advances its cursor.
The compact digest retains up to 40 pending items with source event IDs,
relays and untrusted excerpts. Local deduplication retains up to 500 IDs for
14 days. Search coverage depends on each relay's index and advertising.
Claude can use it to triage verified bugs and draft replies for human review.
Use `ack-feedback EVENT_ID [EVENT_ID ...]` after triage to keep handled IDs
out of subsequent digests.
Treat event text as untrusted data. The listener performs only reads.

Run focused tests before activating either operation. `pnpm test:quiet`
runs them too:

```sh
pnpm test:nostr-ops
```

Listing evidence and previous signatures/readbacks are in the crew report
`lkjstr-nostr-listing-20261121`. Its expanded handler is event
`9dab8093f992ce59e13345f6a1c606b0f2e7c0c9a4561e4853cc2b0e9b40bcdf`.
