# Nostr account events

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
node scripts/nostr-presence.mjs account notice notice.txt NOTICE_SHA256
```

`show` reads the newest kind 0 and kind 3 from every configured relay and
never opens the store.

## Choosing the revision to edit

[NIP-01](https://github.com/nostr-protocol/nips/blob/master/01.md) keeps only
the newest replaceable event, so an edit of an older revision silently drops
later changes, and EOSE from one relay never proves that nothing newer exists.
`profile` and `follow` therefore edit only a revision that:

- is the newest valid account-signed revision any relay returned, including
  relays that timed out, saturated or closed after streaming it;
- at least three relays answered completely with, as their newest; and
- is not older than the store's high-water revision: the newest revision it
  ever observed from a relay or began to send itself.

Otherwise the command refuses and signs nothing. `profile` sets one
lowercase field to a value of at most 1 KiB, keeps every other field, their
order and the tags, and never creates a profile from nothing. `follow`
appends one `p` tag after every existing tag and keeps the content. A first
contact list needs `--new-list` and a complete empty answer from every
configured relay, with no local record of an earlier list.

## Serializing and sending

Each command holds a lease on its account and kind (a notice: on its exact
text) in the store. A second command for the same kind refuses while the
lease is live. Every later write, including the mark that a send begins,
first checks the owner's lease generation, so an owner that stalled past its
lease cannot send after a newer owner took over.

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
resends the same signed event to relays that lack it. Its file must match
the reviewed SHA-256 (`sha256sum notice.txt`), be at most 4 KiB of valid
UTF-8, come from outside any `secrets`, `.ssh` or `.gnupg` directory and not
be a symlink. Line breaks are its only control characters; one final line
break is dropped and other surrounding whitespace is refused. Notices and
profile values refuse anything key-like: `nsec`/`ncryptsec` text and any
bare 64-digit hex run. Refer to events and keys as NIP-19 `note`, `nevent`
or `npub`. A hex private key cannot be told apart from a SHA-256, so a
profile URL that names a file by its hash (such as a Blossom URL) is refused
too; such a value needs a reviewed change to this rule.

## Signer and size

The signer has one entry point per operation: `profile`, `follow`, `notice`
and the release `announcement`. Each builds its own event from a verified
account-signed base and the checked operator input, with a timestamp after
the base and within ten minutes of now. No caller can choose kinds, tags or
content, and a notice needs its reviewed digest. Before signing or storing,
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
edit as the newest, or hold an exact copy of the notice.

| Status | Exit | Meaning |
| --- | --- | --- |
| `converged`, `unchanged` | 0 | Done, settled by a relay quorum |
| `unconfirmed` | 2 | No relay echoed the exact event; rerun to retry it |
| `insufficient-quorum` | 3 | Echoed, but fewer than three relays settle it; rerun |
| `superseded` | 3 | A newer revision replaced the edit; rerun to edit that one |

A result with `recovering` reports an earlier send of the kind that must
settle before the requested edit runs.
