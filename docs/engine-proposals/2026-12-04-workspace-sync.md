# Workspace sync revisions

## Purpose

Record the revision fields used by [private workspace sync](../sync.md).

- A `SyncRequest` write accepts optional `after: { at, id }` from the observed revision.
- A write's `SyncResult` with status `unchanged` returns the matching signed revision in `records`.
