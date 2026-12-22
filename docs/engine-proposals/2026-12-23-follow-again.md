# Follow again and whole follow lists (2026-12-23, protocol 39)

## Purpose

Return everyone a lost follow list named in one press, and never publish a follow list that drops people without the
reader seeing it. Losing a follow list to another client is the most repeated complaint of Nostr users.

## Follow many without a pack

- `PROTOCOL_VERSION` 39. `follow.many` takes `pubkeys` with either both `address` and `revision` (a pack, at most 500
  keys, protocol 38) or neither (people from recovered copies, 1 to 4096 distinct keys). One without the other is `rejected`.
- The edit waits for the account's current list from its relays, then adds the missing keys to it. Existing follows,
  petnames and other tags stay. It removes nobody.
- While a [recovery](2026-12-14-follow-care.md) holds a newer copy, the edit fails with `follow-list-newer`.
- A result over 4096 tags fails with `too-large`, since a later recovery could not read it.

## Whole lists from napplets

- A kind 3 event a napplet asks to publish waits for the fresh list as a follow does.
- With no list held and none confirmed absent it fails with `list-not-loaded`.
- One that leaves out anybody followed now fails with `follow-list-smaller`, before signing. Taking people off is the
  reader's own act in lava89. An added person is allowed after the usual confirmation.
- The check runs again when the signature returns. The new event is always later than the list it replaces.

## Napplet reads

A napplet's one-shot `relay.query` opens with `finite`: each filter's own `limit` then also bounds the stored events it
returns, newest first, as NIP-01 says. `relay.subscribe` applies the limit to stored events in the page and keeps
delivering new ones.

## Recovery

Twenty relays instead of six: see [probe coverage](2026-12-14-follow-care.md#probe-coverage).
