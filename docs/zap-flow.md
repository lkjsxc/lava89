# Zap flow

## Purpose

The Zaps tab shows zaps as relays deliver them: amount, who zapped whom, the
comment and what was zapped, newest first. It is the `zaps` source of the
ordinary feed, so arrivals above the reader are counted by the new-notes pill
and never move the row being read (design.md, Lists). The look is in
[design.md](design.md#zaps-tab); the protocol entry is
[2026-12-13-zap-flow.md](engine-proposals/2026-12-13-zap-flow.md).

## Scopes and relay reads

`Query.show` picks the scope. Everything is client-side over the reader's read
relays; no indexer or service is involved.

- `global`: kind 9735 with no tag filter, limit 200.
- `following`: kind 9735 `#p` (recipient) and a second filter `#P` (payer),
  each with at most 1000 of the account's follows.
- `me`: the same two filters with the account's key.

Signed out, only `global` applies; the other scopes are empty. The optional
`P` tag names the payer, so a scoped flow finds a sent zap without it only when
its recipient is also in scope. History paging reuses the ordinary `until` page.

## What a row has been checked for

Raw kind-9735 receipts in scope are only candidates (`zap_flow::candidates`):
they page the relays and are the native query rows whose nearby targets feed
the ordinary zap demand (`zap_visible.rs`: 128 targets per view, four provider
requests at a time). They are never an accounting input.

Rows come from `zap_flow::ledger`, the accounting-ready projection. Each
candidate resolves through `Receipts::canonical` to the canonical retained
provider-authorized receipt of its payment
([zaps.md](zaps.md#trust-and-amounts)): the signer is the `nostrPubkey` of the
recipient's verified Lightning address, the request, invoice, description hash,
amount and target agree (`zaps::receipt`). The payment identity is
(provider, recipient, payment hash); the oldest retained receipt is canonical.
The ledger deduplicates by payment before ordering and cutting to 200 rows, so
a republish lists once, as its original, even when the original is older than
the candidate window. Totals and Most zapped in the interface read these rows
only, and the note totals read the same ledger.

A receipt with no verdict yet, with no known provider, signed by anyone but the
recipient's provider, or malformed is never a row. `SubState.zapEvidence` on a
`zaps` subscription counts such candidates in scope as `unverified` (mutes
applied by tag) with phase `ready`: a forged or refused claim is not a failed
tab, and far candidates are checked only when read near. The tab shows the
count. `amountMsat` is the invoice amount: the provider's word that it was
paid, not independent proof of settlement.

## Duplicates, mutes, snippets

- One row per logical payment, as above.
- A row is left out when the reader muted its recipient or its public payer
  (public and private mute lists).
- Anonymous zaps name nobody; private (DIP-03) zaps also keep their comment
  encrypted. Public comments are cut at 500 characters.
- `snippet` is the first non-empty line of a known, visible note-like target
  (kinds 1, 42, 1111, 30023) without a content warning; `noteId` alone opens
  the thread otherwise. Profile zaps carry neither. Address-only zaps are not
  accepted by the provider check, so never listed.

## Bounds

- Rows: at most 200 per flow. Global selection looks at the newest 400
  retained receipts; scoped selection scans 1500 plus, for `me`, the 400 newest
  that tag the account. Verdicts live in the existing receipt ledger
  (`MAX_RECEIPTS`); the flow keeps no state of its own.
- Native rows (fresh counts, reading demand) are the candidates, so the pill
  can count a receipt that never draws.
- The flow is not part of the public render cache (`cache_policy.rs`).

## Verification

`crates/lava89-core/tests/engine_zap_flow_ledger_test.rs` is the offline
regression: a no-provider receipt, a trusted receipt, an authorization
mismatch and a republish across the candidate window; unauthorized amounts
never reach rows or the note total and the trusted payment lists once.
`engine_zap_flow_test.rs` and `engine_zap_flow_scope_test.rs` cover rows,
malformed receipts signed by the real provider, republished duplicates, scopes,
mutes, anonymous zaps and the relay filters. `web/tests/zap-flow.test.ts`
covers the exact total, ranking, row drawing, the unconfirmed count and the
mock scopes. `pnpm shots --scenes=zaps` draws the tab.

## Limits and next steps

- Rows appear only after the recipient's provider is discovered and the
  receipt checked; receipts far from the reading position wait until read near.
- The total covers the rows in the loaded window, not a time range.
- Public relays may cap or omit kind 9735 history; the flow shows what the
  read relays send, not the whole network.
