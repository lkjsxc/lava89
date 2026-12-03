# Workspace sync revisions

See [private sync](../sync.md) for conflict handling.

- A `SyncRequest` write accepts optional `after: { at, id }` from the observed revision.
- A write's `SyncResult` with status `unchanged` returns the matching signed revision in `records`.
