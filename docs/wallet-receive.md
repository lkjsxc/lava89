# Native wallet: receive and redeem

## Purpose
The Worker discovers signed kind 9321 nutzaps for the active account's p tag,
advertised sat mint URLs, and receiving key. It repeats a bounded 128-event
window on at most three advertised relays (overlap, not an advancing cursor).
Partial relay discovery is reported; new redemption requires complete coverage.
Signed 7376 history suppresses already redeemed event IDs. A new nutzap is
never redeemed automatically, including from a trusted mint.

## Validation and journal

Explicit redeem checks the encrypted 17375 wallet trust list and matching
10019 record, the recipient, sat unit, mint URL, supported keysets and proof
amounts. It verifies DLEQ and a simple P2PK lock to the receiving key
(compressed 02 prefix). Unsupported refund, extra keys, and SIG_ALL are
refused. NUT-07 must report every input UNSPENT before mutation. Input fees
are deducted and the net amount is split into fresh blinded output proofs.

Before swap, the Worker commits an account-scoped NIP-44 encrypted journal
in IndexedDB with a compare-and-set transaction. No mint secret, proof,
private key or journal ciphertext is projected to the page. Only one
operation is in flight per account slot. Recovery repeats NUT-09 restore
and NUT-07 checks using the precommitted output secrets. Only if no
promises exist and all inputs remain UNSPENT may the same swap be submitted.
Ambiguity, mixed or spent inputs without matching restored promises, and
PENDING fail closed. Recovery never generates replacement outputs.

After verified unblinding, new proofs and exact signed publication events
are durably committed before publication. A 7375 token is created and a
7376 history event references the redeemed 9321 and created token. Incoming
proofs did not come from a local 7375, so there is no old token to delete:
no kind 5 is sent and the new token's del list is empty. Send/rollover of
existing wallet tokens is outside this slice. Only the original owned
write routes may receive the publication. Recovery retries exact signed
events and clears the journal only after reading both back on every route.
Stored proofs are included in the balance projection and deduplicated by Y.

A journal survives Worker termination, lease loss, and account lock;
recovery requires the same authorized account and receiving key. A device
or relay loss is not covered. An independent device that loses a race can
be left with an unresolved intent; it must not guess whether money moved.
A malicious mint/relay can withhold or lie; NUT-07 is not proof of solvency.

## Contract

Protocol 27 is additive: incoming rows have unverified, pending, or redeemed
phase. The redeem command takes an event ID. An interrupted operation exposes
journal phase prepared, stored, or publishing and a retry ID (the event ID).
Watching or refreshing resumes a previously authorized journal, not new
incoming events. Invoice receive and send remain unsupported. Only local
and NIP-46 bunker signers are supported; NIP-07 is not used.

The exact cashu 0.18.1 primitives probe exceeded the 20% gzip budget. This
slice uses existing k256, SHA-256 and bounded Worker transport instead.
The local gate uses CDK FakeWallet, disposable keys, and loopback relays.
No real funds, public relay or real Lightning payment are involved.
