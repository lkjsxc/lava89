# Library resource budgets

## Purpose

Size per-client state for the work it retains. The browser library owns these
options. The app has no new wire fields.

- `init.budgets` carries optional integer limits from `createClient` to the dedicated Worker.
- `start_library(storage, emit, budgets)` validates the settings before opening or restoring IndexedDB.
- `queryBytes` and `maxPending` stay in the caller because it owns collected results and outstanding operations.
- Both query forms accept `maxEvents`. The detailed form reports the existing `event-cap` cause for either local limit.

See [defaults and ranges](../../lib/README.md#limits). The numbers are
reservations for individual resources, not a process heap measurement.

## Ownership

Charge the subscription once for its deduplication window and local scans,
then for each filter and relay pair, including page evidence and cloned filter
data. Validate the replacement route matrix before ending detailed queries or
changing live wires. Release reservations on removal. The per-wire batch
size and historical page size still apply when a subscription spans many
filters. The shared reader pool admits up to 64 routes.

Each publication retains its original charge until settlement, including
during reconfiguration. Never discard an AUTH refusal to admit a new one.
The browser caller releases the query's reservation on every terminal path.
Events returned to the caller then belong to the caller.

The store uses its managed byte ledger. Cache hits search resident events
independently of the startup verification allowance. Snapshot and restore
use both the serialized byte budget and the caller's signature work limit.
The [verification cache](../engine-verification-pressure.md#repeated-authors)
owns public points only. All state is per client and dies with the Worker.
