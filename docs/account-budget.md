# Device account budget

## Purpose

The engine reserves 16 MiB for saved identities and notification timestamp
ties. This matches the private draft guard's snapshot read budget. Each
identity costs its serialized account bytes, including relay hints, remote
session data and encrypted keys, plus space for the 6,000 event IDs that a
Seen action can retain at one timestamp. A counting writer measures the
encoded entry without building another copy of private text. The reservation
stays the same when a vault locks or unlocks.

At 67 bytes per quoted ID with a separator, the reservation allows up to 41
small identities. Longer relay lists can consume the remaining room earlier.
The budget bounds these two resources. Payment history, channel cursors,
pairing and wallet records have their own policies. A full snapshot can still
exceed the private draft reader's separate 16 MiB input guard.

Admission checks the proposed set before changing the active identity,
replacing a signer or clearing a pending pairing. A replacement pays only
for the proposed entry. A rejected change reports too-large and keeps every
existing account. Removal releases the reservation. Restore checks the same
budget and the existing public-key, duplicate and active-account rules.
A failed load leaves the saved record intact and unavailable. An older
Worker that cannot load more than 32 accounts also fails closed.

The engine derives a maximum for consumers that receive only public IDs.
Discovery, notification heads, AUTH, private lists, DM signers and note
routes include every admitted account. Their scheduling limits still apply.
The engine maintainer should exercise those consumers whenever the budget
changes. A successful account write alone cannot detect a discarded signer
or a missing read after restart.

See [account persistence](account-persistence.md) for transaction and
revision ownership. Native coverage lives in engine_account_budget_test.rs
and engine_notification_fairness_test.rs.

The public face and write-route caches follow the admitted account array.
The engine/cache maintainer should check cold readback beyond account 32,
including the active face, locked state, read-only exclusions and removal.
These optional projections use browser storage and never grant authority.
