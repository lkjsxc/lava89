# Protocol 12 storage inspection additions (2026-11-16, verified)

## Purpose

- `storage.inspect {req}` requests one owner-scoped, finite observation; it does not mutate storage.
- `storage.close {req}` cancels only that client's pending observation and suppresses late effects.
- `storage {req,report:StorageReport}` returns independently settled memory, row-count and origin components.
- `StorageReport.startedAt` records admission in this Worker's monotonic millisecond clock.
- `StorageReport.finishedAt` records report settlement in that same clock; neither time is UTC.
- `StorageReport.memory.events` counts retained signed-event records at admission.
- `StorageReport.memory.eventPayloadBytes` sums retained event string bytes, preserving existing Stats semantics.
- `StorageReport.memory.at` records the memory observation, separate from later browser callbacks.
- `StorageReport.persistedEvents.phase` is ready, unsupported, failed or timeout; unknown has no numeric substitute.
- `StorageReport.persistedEvents.count` exists only for a successful readonly events transaction's exact row count.
- `StorageReport.persistedEvents.at` records that transaction's completion callback, only when ready.
- `StorageReport.origin.phase` independently describes the browser estimate's ready/unsupported/failed/timeout outcome.
- `StorageReport.origin.usage` carries only the returned safe-integer approximate origin usage when ready.
- `StorageReport.origin.quota` carries only the returned safe-integer approximate origin quota when ready.
- `StorageReport.origin.approximate` is always true for a ready origin estimate; it is not physical event-cache size.
- `StorageReport.origin.at` records the estimate callback in the same Worker clock, only when ready.
- `Engine.storage?` offers `inspect({signal?})` with bounded cancellation and no replay across Worker lifetimes.
See [inspection bounds](../storage-inspection.md) and [merged gate and production evidence](../engine-device-verification.md).
