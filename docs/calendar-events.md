# Calendar events

## Purpose

The Calendars tab lists NIP-52 calendar events (kinds 31922 and 31923) and
one event's RSVPs (kind 31925), read client-side from the reader's own relays.
No indexer or service is asked. It is the `calendar` source; the look is in
[design.md](design.md#calendars) and the protocol entry is
[2026-12-14-calendar-events.md](engine-proposals/2026-12-14-calendar-events.md).
Code: `crates/lava89-core/src/engine/calendar_events/` and
`crates/lava89-core/src/engine/wire/calendar_events.rs`.

## Scopes and relay reads

- Everyone: kinds 31922 and 31923, limit 200.
- Following (`show: "following"`): the same, with at most 1000 of the
  account's follows as authors. Signed out it asks for nothing and is empty.
- With `since` (the reader's local day start, sent by the interface), a second
  filter asks for kind 31923 by `D` tags for that day and the next 60, so an
  upcoming timed event created long ago is still found. The same days pick
  retained events too (up to 400 more), so newer events cannot crowd one out.
  NIP-52 gives date-based events no `D` tag, so they are found by recency only.
- One event (`ref` as naddr or `kind:pubkey:d`): that address, limit 1, and
  its RSVPs by `#a`, limit 500. A target must be a canonical calendar address
  (decimal kind 31922 or 31923, lowercase key, non-empty `d`); anything else
  selects nothing.
- A visible Calendars tab of a signed-in reader may read the account's
  encrypted mutes, as an account feed does ([private-lists.md](private-lists.md)).

Relays cap each answer, so a list is what the reader's relays returned, never
every calendar on Nostr; the tab says so.

## What a row has been checked for

- The store's `d`: the first `d` tag, which must have a value of 1 to 256
  bytes, repeated by any other `d` tag. So a row's address is always the one
  the store keeps the event under. A valid `start`: a real `YYYY-MM-DD` date
  (years 1 to 9999) for 31922, decimal Unix seconds up to 9999-12-31 for 31923.
  Anything else has no schedule and is not a row.
- `end` must be the same form and after `start`; otherwise it is dropped. For
  dates it is exclusive (a one-day event has none). A timed event without an
  end is an instant.
- `start_tzid` and `end_tzid` are kept when they are IANA-shaped (at most 64
  ASCII letters, digits and `/_-+`); `end_tzid` only when it differs. The
  interface checks a zone with Intl before using it.
- `title`, then the deprecated `name`; `summary`; `content` as the description
  with its line breaks. All are bounded and control characters removed.
- Up to four `location` tags (a web address becomes a link), the `g` geohash
  as the centre of its cell (no pin for one or two letters), `image` only as
  an https picture address, up to eight distinct `t` tags, up to four web `r`
  links, and up to 64 distinct valid `p` participants with their role.
  Muted participants are dropped before that cap and the count.
- The store keeps the best revision of each address (latest wins, NIP-01 tie
  break) and refuses events covered by a deletion. Events by muted people are
  left out, the selected event included, and so are muted participants. No
  profile is fetched for a raw `p` tag; only listed participants and
  answerers are.

## RSVPs

An RSVP counts when its first `d` has a value, every `a` tag names the same
canonical address, and it has one status: the `status` tag, or the older `l`
label in the `status` namespace, accepted, tentative or declined. A malformed
RSVP is ignored. It does not hide an older valid one the store keeps under
another `d`. At one `d` the store keeps only the newest revision, valid or
not. Each person's latest
valid RSVP to the address counts once, whatever its `d`. An RSVP is not proof
of an invitation. Muted people are left out. The tally reads the newest 4000
retained RSVPs to the address, picked before that bound; an answer behind
them is not counted. The reader's own answer is found among all of theirs.
At most 200 answering people are listed; the counts cover every answer read.

The reader answers through the ordinary signed publication
(`Publish { k: "rsvp", address, status }`). The engine builds kind 31925 with
`d` = `rsvp-` plus 24 hex of SHA-256 of the address (the same on every device,
so a new answer replaces the old one), `a`, `e` (the retained revision), `p`
(the organizer) and `status`. Its base is the reader's latest valid answer
and whatever the store holds at that `d`, even a malformed or future
revision. The answer is dated one second after the newer of the two when the
clock would not. No `fb` tag is written. A raw applet kind 31925 is refused
before signing (`unsupported-publication`), so only this path makes RSVPs.

- One answer per account and address is with the signer or relays at a time;
  another waits (`rsvp-pending`). Every ending releases it.
- When the signed answer comes back, its base must be unchanged and the
  answer must sort after it. If either changed meanwhile (another device, a
  relay), the signed one is refused (`stale-rsvp`).
- The store keeps the new answer only once a relay accepts it. A signer
  refusal, no route, the publication limit, a relay refusal or silence leave
  the old answer. The tab says an unconfirmed answer is not shown yet; if a
  relay kept it anyway, it is stored when that relay serves it.
- An accepted answer must then be the reader's current one. If a newer
  revision reached the store first, the result keeps the delivery but fails
  as `superseded-rsvp` (code `rejected`). One already stored from the relay's
  echo succeeds.

## Not done

Calendars (kind 31924) and their membership, recurring series, free/busy, and
creating or editing events. Date-based upcoming events created long ago are missed when newer
events fill the relay page.
