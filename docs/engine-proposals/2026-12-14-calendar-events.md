# Calendar events (2026-12-14)

## Purpose

- `Source` `calendar`: NIP-52 calendar events as `CalendarRow`s (`kind: "calendarEvent"`, calendar-types.ts), in
  start order; `show: "following"`, `since` (the reader's day start) and `ref` (one event) as in
  [calendar-events.md](../calendar-events.md).
- `CalendarRow` on a selected event adds `summary`, `description`, `links`, `participants`, `rsvp` and `myRsvp`.
- `Publish` `{ k: "rsvp", address, status }`: the reader's kind 31925 answer to a retained event.
- No `PROTOCOL_VERSION` step: the interface and the Worker ship together, and an engine without the source answers
  it with no rows (the tab then says the relays hold no events).
