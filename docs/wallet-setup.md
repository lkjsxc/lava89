# Native wallet setup (NIP-60/61)

## Purpose

Protocol 27 remains additive. The Worker accepts `wallet.command` with `type: "setup"`, one to four mint URLs and
the account's two or three write relay URLs. Existing or partially discovered wallets are never overwritten;
replacement and recovery of an interrupted publication need a separate migration design. No money moves in setup.

First omit `confirm`. The Worker checks current signed account routes, reads the account's bounded routes to
establish absence, and checks NUT-06 info, active sat keysets and their curve points using GET. A read-only NUT-07
probe with a fixed public Y tests cross-origin POST without sending a wallet proof. NUT-11 and NUT-12 must be advertised.
`awaiting-trust` contains `setupPreview`: exact mint URLs, active keyset IDs, key/fee fingerprint, relay URLs,
one-use approval and expiry (120 seconds). This is capability checking, not proof of a mint's solvency or honesty.

Only after explicit acceptance, send the same command with `confirm` equal to the returned approval. It is tied to
the initiating client and authority. Refresh, close, account changes and expiry invalidate it. The Worker repeats
preflight and absence checks; a changed keyset or route invalidates the approval. It generates a fresh independent
even-Y scalar from the host CSPRNG, encrypts the NIP-60 tags to the account and signs both events before publishing.
The device or NIP-46 signer is used; the NIP-07 page plaintext boundary remains unsupported.

The Worker sends one signed kind 17375 to each approved write relay, waits for positive ACK and exact event readback
on each, then sends the kind 10019 receiving information and similarly reads it back. It checks the wallet event again
and projects the normal discovery state; the operation reports complete only for a matching receiving key.
A failed write or ambiguous result is partial and needs refresh. There is no automatic retry or key rotation.
A relay can omit events; even several EOSEs cannot prove global absence, and two independent devices can race.
Limits: four mint URLs, four bounded HTTP requests per mint per phase, at most three discovery/write routes,
5 s per connection/request, capped event/frame/byte budgets. Relays requiring NIP-42 auth fail closed for this path.

CDK 0.18.1 (exact wallet-only features, no default features) type checks for WASM with worktree-local Clang.
The production-shaped size probe links receive, mint and send without a browser database adapter. It is not
the shipped engine. The full WalletDatabase implementation, durable encrypted operation journal, HTTP behavior
and independent crypto review remain prerequisites for money movement. No TS Cashu library is bundled.
The local setup gate uses CDK mintd 0.18.1 with only FakeWallet and SQLite, fresh database, seed and ports.

The user-facing setup flow is owned by Claude; `mock/wallet-fixtures.ts` has a trust preview state.
