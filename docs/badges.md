# Badges

## Purpose

The Badges tab shows NIP-58 badges as the reader's read relays return them:
what a person shows on their profile, what they were awarded, one badge and
who holds it, and badges recently awarded to follows or anyone. It is
read-only: it issues nothing and edits no profile list. The look is in
[design.md](design.md#badges-tab); the protocol entry is
[2026-12-14-badges.md](engine-proposals/2026-12-14-badges.md).

## Events

- Badge definition: kind 30009, addressable by its `d`. `name`,
  `description`, `image` and `thumb` tags describe it. The newest retained
  event at the address is the one shown.
- Badge award: kind 8 with one `a` tag naming a definition and `p` tags
  naming recipients.
- Profile badges: kind 10008, ordered `a`/`e` pairs. The deprecated kind 30008
  with `d` = `profile_badges` is the same list (NIP-58 asks clients to read
  it); the newer of the two wins, kind 10008 on a tie.

`lava89_protocol::nip58` parses these alone. Display fields stop after 1024
tags, a list after 64 pairs, identifiers at 256 bytes, names at 120 and
descriptions at 1000 characters. Authority is never read from part of an
event: an award with more than 1024 tags names no badge.

## What counts as an award

An award counts for a person only when all hold (`nip58::awards`):

- its signer is the author of the badge it names: the issuer is the pubkey
  inside its single `a` address `30009:<issuer>:<d>`;
- it has exactly one distinct `a` value, and that is a valid badge address
  (the same value repeated is one; an `a` tag without a value is malformed);
- one of its `p` tags is that person.

A pinned pair (`a` then `e` in the profile list) counts only when the award
at `e` is retained and counts for the list's author with the same `a`. A
lone `a` or `e` is ignored, and a badge listed twice keeps its first place.

## Views and rows

`engine/badges.rs` picks the view; `badges_check.rs` decides the rows;
`wire/badges.rs` projects them.

- A person (`pubkey`, or an npub/nprofile `ref`; `show` = `mine` for the
  reader): pinned badges first in list order, then other awards the relays
  returned, newest first, each badge once. A pinned badge's `status` is
  `verified`, `checking` while its award is still asked for, or `missing`
  once every read for it finished without it; another retained award of the
  same badge to the same person makes it `verified` with that award. A pair
  whose award disagrees is refused as a claim, and that award still counts
  for the badge it really names. Pairs whose award disagrees,
  and awards naming a badge their signer did not issue, are never rows;
  `SubState.badges.refused` counts them.
- A badge (`tag`, or an naddr `ref`): its row with `holders`, then one
  `badge-holder` row per recipient, newest award first, each person once.
  Only awards signed by the issuer are asked for and counted.
- Following (`show` = `following`): badges awarded to people the reader
  follows, ranked by their newest such award; `holders` counts follows only.
- Recent (anything else): badges awarded on the read relays, then recent
  definitions nobody has been seen to hold (`holders` 0).

A row without a retained definition still lists, with its `identifier`; the
interface says the definition is not found.

## Pictures

`thumb` is the smallest sized `thumb` at least 128 px (a 64 px box at 2x);
when every sized one is smaller, the full `image`, else the largest; an
unsized `thumb` is taken only when no sized one is usable. `image` is the full
picture for the badge's own view. Only https URLs pass; others are dropped.
The interface draws a monogram when a picture is absent or fails.

## Mutes and deletions

Muted people (public and private mute lists) are left out as issuers, as
recipients and as holders before anything is counted. An explicitly opened
badge of a muted issuer shows its row with no recipients. A muted person's
own view has no rows, asks the relays for nothing of theirs, and its state
carries `badges.muted` so the interface says why.

Deletions apply through the event store: a deleted award no longer counts,
so its pin falls back to `checking`; a deleted definition leaves its badge
undescribed, still earned. A Badges view asks for them itself (NIP-09 kind 5),
each of its own signer, for everything its rows and counts rest on: by id,
every award it counts (in a list view, each award that first counted a
recipient), the selected profile list and each shown definition's retained
event; by `#a`, each shown definition and both profile-list coordinates
(`10008:<holder>:` and `30008:<holder>:profile_badges`). Targets go 120 to a
read: at most 18 by id and 2 by address, and more for a long pinned list.
The store applies only a deletion signed by the deleted event's author.

## Relay reads

All reads are client-side over the read relays; no indexer is involved.

- A person: kind 10008 and kind 30008 `#d profile_badges` by them; kind 8
  `#p` them, limit 200; each pinned award not retained, by id, adding the
  relay the pair names when it is a valid one.
- A badge: kind 8 by its issuer `#a` the address, limit 200.
- Following: kind 8 `#p` up to 500 follows, limit 200. Rows, counts and their deletion
  fences use every follow, so a retained award from a later follow is still fenced. Signed out: nothing.
- Recent: kind 8, limit 200, and kind 30009, limit 50.
- Every view: kind 30009 by issuer `#d` for up to 64 badges at a time,
  missing definitions first in view order. Once every route answers or stops,
  even a missing definition gives up its place to the next badge. The view
  also asks for kind 0 for up to 64 issuers and recipients and for deletions.
  A pinned award lookup settles when all its routes answer or stop.

## Bounds

- At most 120 badge rows, and 200 recipients for one badge.
- Each view scans at most 2000 retained awards; the list views scan the
  newest kind-8 events in the store.
- Coverage is what the read relays return and the store retains, never all
  of Nostr; the interface says so.
- Badge views are not part of the public render cache (`cache_policy.rs`):
  their rows carry lookup progress.

## Verification

`crates/lava89-protocol/src/nip58_test.rs` covers definition fields, unsafe
links, thumbnail choice, issuer-only awards over every tag and pair parsing.
`crates/lava89-core/tests/engine_badges_test.rs` covers pinned pairs against
forged, swapped and misdirected awards, the refused count, both profile list
kinds, replaced definitions, deleted awards, recipients, mutes and the list
views. `engine_badges_reads_test.rs` covers the relay filters and references;
`engine_badges_review_test.rs` muted holders (public, private, per account),
unresolved pins, deletions found by a Badges view against a relay, and which
definitions a long view asks for; `engine_badges_fence_test.rs` each deletion
form, 121 holders, 120 badges with a list, 70 definitions and Following
behind unrelated awards and past 500 follows, against a relay that honours every filter.
`web/tests/badges.test.ts` covers drawing; `pnpm shots --scenes=badges`.

## Next steps

- Pinning and unpinning a received badge (a signed kind-10008 edit that keeps
  unrelated tags), as its own slice.
- Badges on the profile header, read from the same rows.
