# Near reference cards

## Purpose

Show each distinct top-level reference at its reading-order position without eagerly fetching
every referenced post.

## Interface

- `open.referenceViewport` opts a view into viewport-driven quote hydration.
  The view opens without this option when viewport measurement is unavailable and draws
  the cards immediately. The existing reference collector applies in that case.
- `references {sub, ids}` supplies up to 32 near card identities (event IDs or public address
  pointers) in reading order. The engine intersects these with the visible-row references.
  Hidden or closed views do not own relay requests.
- Reference-card projection retains every eligible top-level target. The finite reference
  lane and nested event-context width and depth remain bounded. The frontend mounts four
  near card bodies per frame.
