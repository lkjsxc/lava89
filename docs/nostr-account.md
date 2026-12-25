# Nostr account events

## Purpose

How the app account's own events are chosen, signed, sent and confirmed.
The operational store, its backups and the release queue are described in
[nostr-operations.md](nostr-operations.md).

## Commands

Nobody signs in to the app account by hand (owner, 2026-12-14). Profile
fields, follows and notices that are not release notes go through the same
isolated signer, by an explicit operator command:

```sh
node scripts/nostr-presence.mjs account show
node scripts/nostr-presence.mjs account profile FIELD VALUE
node scripts/nostr-presence.mjs account follow HEX_PUBKEY [--new-list]
node scripts/nostr-presence.mjs account relays
node scripts/nostr-presence.mjs account notice notice.txt review.json
```

`show` reads the newest kind 0, kind 3 and kind 10002 from every configured relay and
never opens the store.

## Choosing the revision to edit

[NIP-01](https://github.com/nostr-protocol/nips/blob/master/01.md) keeps only
the newest replaceable event, so an edit of an older revision silently drops
later changes, and EOSE from one relay never proves that nothing newer exists.
`profile`, `follow` and `relays` therefore edit only a revision that:

- is the newest valid account-signed revision any relay returned, including
  relays that timed out, saturated or closed after streaming it;
- at least three relays answered completely with, as their newest; and
- is not older than the store's high-water revision: the newest revision it
  ever observed from a relay or began to send itself.

Every read under the lock raises the high-water revision before anything
acts on it, so a newer revision that only the first of the two reads saw
still refuses the edit, and a first contact list too. An EVENT a relay sends
past the read limit is still checked as evidence before that answer counts
as saturated; a saturated answer is never complete.

Otherwise the command refuses and signs nothing. `profile` sets one
lowercase field to a value of at most 1 KiB, keeps every other field, their
order and the tags, and never creates a profile from nothing. `follow`
appends one `p` tag after every existing tag and keeps the content. A first
contact list needs `--new-list` and a complete empty answer from every
configured relay, with no local record of an earlier list.

`relays` publishes the relay list ([NIP-65](https://github.com/nostr-protocol/nips/blob/master/65.md))
so that other clients find the account's notes and send it replies. It takes
no input: the list is the relays these commands post to and read. A first
list needs the same complete empty answers. The account has no list of
message relays (kind 10050) on purpose: nobody signs in to it, so a private
message would go unread. Its profile names `lava89@lkjsxc.com`, which
lkjsxc.com answers for; the app's own site has no `nostr.json` to serve.

## Serializing and sending

Each command holds the writer lock of its account and kind for its whole
run, across every send and socket teardown: an exclusive SQLite lock on a
file in `account-locks/` beside the store. The OS keeps it while the process
lives, even when it is suspended, and releases it when the process dies, so
a second command refuses until the first can no longer send. Each owner
also takes a new generation, and every write, including the durable mark
that a send begins, checks it inside its own transaction.

Before a new edit, the command settles what the store already sent for that
kind. An earlier send older than the high-water revision is superseded. When
the high-water revision is our own stored event and a quorum does not serve
it, that exact event is resent first, and the new edit waits until it
converges.

The desired change is judged against the chosen revision first. When the
revision already has it, the result is `unchanged` and nothing is signed. An
edit is bound to its base revision and exact result, so setting A, then B,
then A signs a new edit over B. The same command over the same base reuses
its stored signed event. After the exact-ID preflight, the base is read
again at the send itself. A newer revision voids an unsent edit; too few
agreeing answers postpone it.

A notice is one immutable intent: its exact text. Rerunning it rechecks and
resends the same signed event to relays that lack it. A store converted from
the first schema can hold several signed copies of one text: the copy with
any sign of a send is resent, and more than one such copy is refused rather
than sending another note.

A notice needs a Claude review JSON with `reviewer: "claude"`, `verdict:
"approved"`, `notice_sha256` (from `sha256sum notice.txt`) and `evidence`.
The digest proves only that the bytes are the reviewed ones; the review is
what authorizes them. The file must be at most 4 KiB of valid UTF-8. Both
files are opened one path component at a time, each relative to the one
before it, and refused when any component is a symbolic link or a
`secrets`, `.ssh` or `.gnupg` directory, or when the file is not regular.
Line breaks are its only control characters; one final line
break is dropped and other surrounding whitespace is refused. Notices and
profile values refuse anything key-like: `nsec`/`ncryptsec` text and any
bare 64-digit hex run. Refer to events and keys as NIP-19 `note`, `nevent`
or `npub`. A hex private key cannot be told apart from a SHA-256, so a
profile URL that names a file by its hash (such as a Blossom URL) is refused
too; such a value needs a reviewed change to this rule.

## Signer and size

The signer has one entry point per operation: `profile`, `follow`, `relays`,
`notice` and the release `announcement`. Each builds its own event from a verified
account-signed base and the checked operator input, with a timestamp after
the base and within ten minutes of now. No caller can choose kinds, tags or
content. A kind-1 note is signed only from its approval: `notice` reads the
notice and its review itself, and `announcement` takes the store and a
release revision, never a record: inside the publish claim transaction it
reads the row staging wrote (approval time, members and coverage, no signed
event yet), checks the staged draft, Claude review, packet facts, NIP-89
disposition and ship receipt binding, and derives its text from that draft
before any key is loaded. These checks bind what is signed to an
approval record; they are not OS isolation from code in the same process. Before signing or storing,
the outgoing EVENT and the EVENT a relay would return are sized as if every
non-ASCII character were escaped; one over 64 KiB is refused, never
truncated.

## Receipts and status

`account_events` keeps each signed event with its base and intent.
`account_attempts` appends one row per attempt with its preflight,
acknowledgements, readbacks and the newest revision it then saw; later
attempts never change earlier rows. The first exact echo becomes the event's
`delivered_at`, and a later failed read never clears it. `converged_at` is
recorded separately, only when three relays answered completely serving the
edit as the newest, or hold an exact copy of the notice. A kind read that
returns the exact signed bytes is a delivery receipt as well, including when
every ID query failed and when it settles an earlier send before a new edit.
Every locked kind read (`recovery`, `base`, `send-boundary`, `final`)
appends one `account_receipts` row per stored event it carried byte for
byte, naming the relays that held the copy, in the same transaction as that
event's `delivered_at`; a later read that misses the copy adds its own rows
and never replaces an earlier one.

| Status | Exit | Meaning |
| --- | --- | --- |
| `converged`, `unchanged` | 0 | Done, settled by a relay quorum |
| `unconfirmed` | 2 | No relay echoed the exact event; rerun to retry it |
| `insufficient-quorum` | 3 | Echoed, but fewer than three relays settle it; rerun |
| `superseded` | 3 | A newer revision replaced the edit; rerun to edit that one |

A refusal before anything new was sent (another writer holds the lock, the
relays disagree, a newer revision appeared, an unapproved notice) prints its
reason and exits 1, as does a failure while reading or writing evidence;
only the statuses above exit 0, 2 or 3. A result with `recovering` reports an earlier send of the kind that must
settle before the requested edit runs.
