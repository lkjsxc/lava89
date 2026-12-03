# Withdraw to Lightning (protocol 27)

## Purpose

The Wallet tab accepts a signed mainnet BOLT11 invoice with a positive amount and
an unexpired timestamp. The Worker validates the invoice and asks configured sat
mints that can cover the principal for NUT-05 melt quotes. It chooses the lowest
feasible fee reserve (then input fee and mint URL), includes NUT-02 input fees,
and limits the preview to the invoice and mint expiry or two minutes. Only an
explicit authorization can move funds. No proof, output secret, or mint key
crosses the Worker boundary.

## Contract

- `wallet.command {type:"withdraw-quote",invoice}` returns a
  `withdraw-quote` operation with `withdrawQuote` or a typed failure.
- `withdrawQuote` contains the operation and mint quote IDs, mint URL, invoice,
  amount in sat, network fee reserve, mint input fee, quote and invoice expiry,
  optional signed description, and affordability.
- `wallet.command {type:"withdraw",operation}` authorizes that exact
  current preview. Revalidate invoice expiry, selected mint, input fee, proofs,
  and quote state before storing the journal. A changed fee requires a new quote.
- `withdraw` operations expose the pending journal ID, phase, and final fee.
  `retry` addresses the original journal. Never authorize a second melt to recover.
- History projects `method:"lightning"`, direction out, amount and actual fee.
  A reserved operation is shown as pending until it settles.

## Durable settlement

Reserve complete token events in the account's existing encrypted IDB journal
slot using compare-and-set. Store quote, inputs, deleted event IDs, active
keyset and random NUT-08 blank outputs before the only POST to melt/bolt11.
The number of blank outputs covers the maximum possible change (bounded to 16).
Validate the quote identity and amount on every response. PAID requires NUT-07
SPENT for all inputs; unblind and validate change signatures, or recover via
the original quote or NUT-09 restore using the stored blinded output identities.
Actual debit minus change must be within the authorized fee bound.

Persist the verified change before signing the replacement token and private
history. Persist signed events before publishing to the same wallet write
relays. Read back all events before clearing the slot. Retry publication using
the same event IDs, never remelting. UNPAID with every input UNSPENT releases
the reservation; otherwise hold it. PENDING, missing data, inconsistent states,
and failed verification retain the journal for later checks. The watch polls
with bounded backoff and reopening resumes recovery.

## Checks and limitations

`scripts/check-wallet-withdraw.sh` chains the send/payment-UI gate and the
disposable FakeWallet mint/loopback-relay melt tests. The latter exercise paid
change, interruption before dispatch and after request/response, failure,
expiry and renewal. Mock browser journeys cover the visual states and exact
command dispatch. The fixture uses mainnet-format invoices but no real funds.

Real public mint interoperability, solvency, and honest fee reporting remain
unproven. The wallet does not pay amountless or non-mainnet invoices; invoices
are sent only to configured candidate mints. Camera
QR input is separate future work.

## Lightning addresses (LUD-16, LUD-06, LUD-12)

- `withdraw-address {address}` resolves name@domain or Bech32 LNURL
  (optionally with a case-insensitive lightning: prefix). Only public HTTPS
  URLs are accepted; credentials, redirects, private hosts and nonstandard
  ports are refused, as with zap endpoints.
- A successful operation carries `withdrawAddress` (original input, provider
  domain, callback, exact metadata string, plain description, minMsat,
  maxMsat, commentAllowed and expiresAt). It is bound to the last Worker
  operation, not supplied by the page. This public provider data is bounded
  to a 64 KiB response and retained for at most ten minutes of authorization.
- `withdraw-address-quote {address,amount,comment}` checks that provider
  binding, exact whole-sat amount in the advertised msat range, and comment
  length (UTF-16 units, capped at 4096). One GET carries amount in msat and
  optional escaped comment. The signed invoice must commit to the exact
  requested amount and SHA-256 of the original metadata bytes, not
  reserialized JSON. Only then is the existing `withdrawQuote` generated.
- Each provider request has a five-second timeout, no retries or redirects.
  Debounced lookups reuse the ready wallet projection without reading relays.
  The quote uses the same balance and journal checks as direct invoices;
  only explicit Withdraw can authorize the original melt. No new relay
  event or publication path. The provider receives the address, amount and
  optional comment but no account key, Nostr event or proof.
- Errors: address-not-found, address-range, address-mismatch,
  address-unanswered, with provider domain where known. Browser CORS is
  required; no proxy is used. Real public providers are unproven.
