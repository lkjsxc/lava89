# Protocol 18 pinned notes (2026-11-27, assignment authorized)

## Purpose

- `Query.source: 'pins'` reads public kind-10001 `e` members for `pubkey/ref` in list order, separately from Profile chronology.
- `Action.pin {as,id,on}` edits one own-list membership; Undo applies its inverse to the latest verified list.
- `NoteRow.pinned?` marks a row's finite pins-section placement and excludes that placement from persisted snapshots.
- `NoteRow.mine.pinned?` carries the active account's public pin membership on ordinary and pinned rows.
- `SubState.pins? {pending,unavailable}` reports unresolved or unusable public references independently of relay phase.
- `Failure.code`: `stale-list` rejects a signature for a replaced or removed kind-10001 base; `list-edit-pending` reports an edit awaiting its signer.
- `Engine.open(query,receive,owner?,{visible?})` supplies initial visibility atomically through the existing protocol-10 `open.visible` field.
See [pinned-notes.md](../pinned-notes.md) for merge preservation, ownership, bounds and local validation scope.
Protocol 17 public-view additions remain in [history](../engine-proposals-history.md#protocol-17-generic-public-views).
Protocol 6 private-message, signer and account additions are retained in [the early DM ledger](../engine-proposals-dm.md).
