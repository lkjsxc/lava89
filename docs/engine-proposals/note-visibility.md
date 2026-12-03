# Note visibility

## Purpose

- Existing `NoteRow.hidden` gains `revealable?` and a bounded optional matching mute entry `detail?`; the same row key carries a body-free slot.
- `NoteRow.revealed?: {reason}` preserves the reason while displaying an explicitly revealed verified note.
- `Action.note.reveal {sub,key,reveal}` is a local scoped Show/Hide operation on the currently delivered retained verified note.
- `SubState.unshown?` lists typed bounded observations as `{reason,count?,exact}` independent of relay phase.
- `EngineConfig.signedOutGlobalFilter?` exposes the visitor Global repeated-content and author-frequency policy, enabled by default.
- `NoteRow.expiresAt?` and `NotificationRow.expiresAt?` name the earliest applicable expiry for content they carry and suppress snapshot replay.
- `Quote.state` adds `expired` for a verified expiry, with no quoted body.
- `Quote.previews?` carries at most two cards for a resolved quote; `preview.ids` also accepts delivered quote IDs.
- `Quote.nextId?` carries the first nested quote's ID for a single-line reference.
- `Quote.nextRef?` supplies that line as a readable segment with its full URI.
- `Quote.address?` carries an address card's URI, kind, title, summary and cover metadata.
- Unresolved address quotes can carry `Quote.author?` from the pointer's public key.
- `Segment.fallback?` is a reference's kind and cached author; `ReferenceSegment.quote?` (2026-12-03, at most 12 per row) adds its resolved target `Quote`.
- `cache.policy.snapshotWindow?` supplies `{maxAgeMs,through?}` in milliseconds for capture and replay of merged previews.
- Diagnostics add cacheManagedBytes and pendingPersistenceOverheadBytes (managed vs eventPayloadBytes); debug adds pressureScratchBytes (GDSF epochs).
- `relay` rows: a `RelayRow` head (`relay:<url>`), then notes that relay served; its NIP-11 fields are listed in interface-relay.md.
- `open.window?` carries a keyed initial window and its usual row bounds for atomic reopening.
- Optional `EngineStats.extensionSigner` adds availability, pending requests, median method latency, calls per minute and timeouts.
- Optional `Publish.noteKey` binds a persisted composer draft to its signed note across Worker lifetimes.
- `note.outbox {keys}` queries up to 128 composer keys for their signed delivery state.
- `note.outbox {keys,statuses}` reports each retained note ID, phase, attempt count and relay deliveries.
- `note.discard {key}` cancels retries for a queued signed note.
- `note.wake` wakes queued notes when the page returns or the browser comes online.
- P2: `signed` and `publicKey` accept `error: 'cancelled'`; the action returns the same failure code without publication.
Avatar leases are recorded in [history](../engine-proposals-history.md#avatar-lease-additions-2026-11-22).
Signer pairing is recorded in [history](../engine-proposals-history.md#signer-app-pairing-additions-2026-11-29).
