# Note nutzap receipts

## Purpose

Extend [zap receipt views](../zaps.md) with validated NIP-61 note receipts.

- `FromEngine.zap.receipts {req,page}` includes authorized Lightning and ecash actors, exact amounts, provenance and independent relay coverage.
- `ZapReceipt.verification: 'ecash'` identifies ecash rows, which omit the Lightning provider.
- `Counts.zapUnverified?` counts unresolved Lightning claims; invalid ecash claims stay in debug evidence.
- The existing `sendTarget` accepts an optional comment on a note-targeted nutzap.
