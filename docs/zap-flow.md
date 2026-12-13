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

`zaps::flow::check` accepts a receipt only when all of these hold
(`lava89_nips::zap::validate_receipt` with the receipt's own signer):

- the receipt and the embedded `description` (a kind-9734 request) are validly
  signed; the request has a recipient, relays and well-formed tags;
- the BOLT11 invoice is signed, is a mainnet (`lnbc`) invoice, and its
  description hash is the SHA-256 of the exact `description` bytes;
- the invoice amount equals the request's `amount` tag when present, is not
  zero and fits the JavaScript integer range;
- the receipt's `p`, `e`, `a` and `P` tags agree with the request; a
  `preimage`, when present, hashes to the invoice's payment hash.

Malformed receipts never become rows. `amountMsat` is that invoice amount.
This does not prove that the invoice was paid, and the signer is not yet shown
to be the recipient's provider: anyone can sign a receipt for an invoice of
their own. The tab says so in one faint line above the rows.

`checked` is true once the engine's existing provider check accepted the same
receipt ([zaps.md](zaps.md#trust-and-amounts)): the signer is the `nostrPubkey`
of the recipient's verified Lightning address. Visible flow rows feed the
ordinary zap demand (`zap_visible.rs`), so the provider check and missing
zapped notes are fetched for rows near the reading position, within the
existing bounds (128 targets per view, four provider requests at a time).

## Duplicates, mutes, snippets

- One row per (signer, payment hash); the oldest seen wins, so a republished
  receipt cannot count twice in a flow or its total.
- A row is left out when the reader muted its recipient or its public payer
  (public and private mute lists). The native selection sees public mutes
  only; the projection also applies private ones.
- Anonymous zaps name nobody; private (DIP-03) zaps also keep their comment
  encrypted. Public comments are cut at 500 characters.
- `snippet` is the first non-empty line of a known, visible note-like target
  (kinds 1, 42, 1111, 30023) without a content warning; `noteId` alone opens
  the thread otherwise. Profile zaps carry neither.

## Bounds

- Rows: at most 200 per flow. Global selection looks at the newest 400
  retained receipts; scoped selection scans 1500 plus, for `me`, the 400 newest
  that tag the account.
- Verdicts live in the engine's zap state (`zaps::flow::Flow`), keyed by event
  id: a pure function of the signed event, so a kept verdict cannot go stale.
  Each tick checks at most 16 unchecked candidates of visible flows (two
  Schnorr verifications and one invoice key recovery each); a receipt is drawn
  once its check lands. Past 4096 verdicts only wanted ids are kept.
- Native rows (fresh counts, reading demand) are the scope-tagged candidates
  before checks, so the pill can count a malformed or duplicate receipt that
  never draws.
- The flow is not part of the public render cache (`cache_policy.rs`).

## Verification

`crates/lava89-core/tests/engine_zap_flow_test.rs` covers valid rows, four
malformed receipt shapes, republished duplicates, the three scopes, mutes,
anonymous zaps, the provider mark and the relay filters per scope.
`web/tests/zap-flow.test.ts` covers the exact total, row drawing, the visitor's
single scope and the mock scopes. `pnpm shots --scenes=zaps` draws the tab.

## Limits and next steps

- Fake large receipts are possible until `checked`; the total counts every
  listed row. A "checked only" toggle is a candidate follow-up.
- The total covers the rows in the loaded window, not a time range.
- Public relays may cap or omit kind 9735 history; the flow shows what the
  read relays send, not the whole network.
