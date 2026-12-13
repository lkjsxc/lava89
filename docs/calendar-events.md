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
  upcoming timed event created long ago is still found. NIP-52 gives date-based
  events no `D` tag, so they are found by recency only.
- One event (`ref` as naddr or `kind:pubkey:d`): that address, limit 1, and
  its RSVPs by `#a`, limit 500. A target that is not a calendar address
  selects nothing.

Relays cap each answer, so a list is what the reader's relays returned, never
every calendar on Nostr; the tab says so.

## What a row has been checked for

- A `d` of at most 256 bytes and a valid `start`: a real `YYYY-MM-DD` date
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
- The store keeps the best revision of each address (latest wins, NIP-01 tie
  break) and refuses events covered by a deletion. Events by muted people are
  left out, the selected event included.

## RSVPs

Each person's latest RSVP to the address counts once, whatever its `d`. The
status is the `status` tag, or the older `l` label in the `status` namespace;
anything other than accepted, tentative or declined is ignored. Muted people
are left out. Retained RSVPs are scanned up to 4000; at most 200 answering
people are listed on a row, the counts cover all.

The reader answers through the ordinary signed publication
(`Publish { k: "rsvp", address, status }`). The engine builds kind 31925 with
`d` = `rsvp-` plus 24 hex of SHA-256 of the address (the same on every device,
so a new answer replaces the old one), `a`, `e` (the retained revision), `p`
(the organizer) and `status`, and signs it one second after the reader's
previous answer when the clock would not. No `fb` tag is written.

## Not done

Calendars (kind 31924), recurring series, free/busy, and creating or editing
events. Date-based upcoming events created long ago are missed when newer
events fill the relay page.
