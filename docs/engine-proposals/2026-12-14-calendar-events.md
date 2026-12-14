# Calendar events (2026-12-14)

## Purpose

- `Source` `calendar`: NIP-52 calendar events as `CalendarRow`s (`kind: "calendarEvent"`, calendar-types.ts), in
  start order; `show: "following"`, `since` (the reader's day start) and `ref` (one event) as in
  [calendar-events.md](../calendar-events.md).
- `CalendarRow` on a selected event adds `summary`, `description`, `links`, `participants`, `rsvp` and `myRsvp`.
- `Publish` `{ k: "rsvp", address, status }`: the reader's kind 31925 answer to a retained event.
- `PROTOCOL_VERSION` 35. Both calendar tabs need it, so an older Worker, one that lacks the source and the
  publication, is never asked for them. The release train renumbers the step if it lands after a later one.
