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

Rows come from `zap_flow::ledger`, the accounting-ready projection. It reads
the existing receipt ledger, not the candidate window: `Receipts::canonical_all`
yields the canonical retained provider-authorized receipt of each payment
([zaps.md](zaps.md#trust-and-amounts)): the signer is the `nostrPubkey` of the
recipient's verified Lightning address, and the request, invoice, amount and
target agree (`zaps::receipt`). The payment identity is
(provider, recipient, payment hash); the oldest retained receipt is canonical,
so a republish lists once, as its original. Scope (recipient or public payer),
mutes and `until` apply to the authorized record before ordering and cutting to
200 rows, so an authorized payment stays listed however many newer unchecked
receipts push it out of the candidate window. Totals and Most zapped in the
interface read these rows only, and the note totals read the same ledger.

A receipt with no verdict yet, with no known provider, signed by anyone but the
recipient's provider, or malformed is never a row. `SubState.zapEvidence` on a
`zaps` subscription counts such raw receipts in the candidate window (the
newest 400 in scope) as `unverified` (mutes applied by tag) with phase `ready`;
it is not a count of every retained unconfirmed receipt: a forged or refused claim is not a failed
tab, and far candidates are checked only when read near. The tab shows the
count. `amountMsat` is the invoice amount: the provider's word that it was
paid, not independent proof of settlement.

## Duplicates, mutes, targets

- One row per logical payment, as above.
- A row is left out when the reader muted its recipient or its public payer
  (public and private mute lists).
- Anonymous zaps name nobody; private (DIP-03) zaps also keep their comment
  encrypted. Public comments are cut at 500 characters.
- A named zap carries `act`, the exact receipt its Reply and reactions go to
  ([act-rows.md](act-rows.md#zaps)); an unnamed one has none.
- `eventContext` holds one `zap` link to the zapped event, the same link a
  notification has: ok, loading, missing, deleted, muted and so on. A zap of a
  person has none.

## What real receipts look like

Of 24,492 receipts from five public relays (14 days to 2026-12-27) the rules
before that day's change passed 47.6 %. The refused ones were honest, by providers and clients
that skip what NIP-57 only recommends (owner Post 422653). So now:

- An invoice that does not commit to the request is accepted; the provider's
  signature ties the two together (`ZapReceipt.committed` records it). 9,121 did not.
- `lnurl` may be a Lightning address or a URL. It refuses only when it names
  another endpoint than the recipient's. 5,592 were not bech32.
- A wallet server's answer is used whatever address it gives itself. Primal gives
  none, and a person's own domain names the wallet it forwards to; the signed
  profile already chose the server. Null means an optional field is absent.
- Repeated `k` tags and unusable relay URLs among usable ones are accepted.
- A request with only an `a` tag (a live stream, some articles) is a zap of that
  address (`Target::Address`).
- A receipt whose event is not here is **provisional**: listed and announced, but
  counted as unverified and not in a note's total. When the event arrives, its
  author or split, address and kind settle the receipt (`receipt_fit.rs`). The
  provider is not asked again: it vouched already and may have changed since.
- A live stream also accepts zaps to the host it names; a service often publishes
  for the person on air.
- Another revision of a zapped address is another answer: a refusal is redone.
- Verdicts are saved only when final. A saved refusal carries the rules it was
  made by (`cache_zaps.rs`, `RULES`); older ones are checked again and replaced.

Still refused: an unreadable or unsigned request, `p`, `e` or `a` differing from
the request, another amount, another signer.

## When the wallet server cannot be asked

Of 600 random receipts of those, 88 % could be checked against the recipient's
server from a browser and 3 % were signed by another key than it names today; most
of the rest had a server that did not answer. A receipt is **unverified**
(`Receipts::shown`) when the recipient has a Lightning address, its server gave no
usable answer, and everything else about the receipt holds. The next real answer
confirms or removes it. A server that says it has no zaps, a recipient without an
address and a browser that is offline make nothing unverified.
The engine rechecks a claim when the recipient profile changes or a refused address receives a new revision.
The relay event limit is 1 MiB, including long articles. The 64 KiB limit applies to provider responses.

Notifications, Me and a profile's Zaps show it, marked, without controls. It is in
no total or ranking and raises no unread mark. Everyone and Following leave it to
the count: anyone could fill them with amounts nobody vouches for.

## Bounds

- Rows: at most 200 per flow, chosen from the whole receipt ledger
  (`MAX_RECEIPTS`, one pass per projection); the flow keeps no state of its own.
- Candidates: global looks at the newest 400 retained receipts; scoped scans
  1500 plus, for `me`, the 400 newest that tag the account, and keeps 400.
  Receipts are checked only once a candidate is read near, so a receipt that
  never entered a window near the reader is not in the ledger yet.
- Native rows (fresh counts, reading demand) are the candidates, so the pill
  can count a receipt that never draws.
- The flow is not part of the public render cache (`cache_policy.rs`).

## Verification

`crates/lava89-core/tests/engine_zap_flow_ledger_test.rs` is the offline
regression: a no-provider receipt, a trusted receipt, an authorization
mismatch and a republish across the candidate window; unauthorized amounts
never reach rows or the note total and the trusted payment lists once. It also
pushes two authorized payments out of the window with 400 newer unchecked
receipts and no republish: both stay listed, newest first, in global and `me`.
`engine_zap_flow_test.rs` and `engine_zap_flow_scope_test.rs` cover rows,
malformed receipts signed by the real provider, republished duplicates, scopes,
mutes, anonymous zaps and the relay filters. `web/tests/zap-flow.test.ts`
covers the exact total, ranking, row drawing, the unconfirmed count and the
mock scopes. `pnpm shots --scenes=zaps` draws the tab.

## Limits and next steps

- An article's own total leaves out zaps that name only its address, and a zap that
  names a replaced revision by `e` stays provisional.
- A post that splits its zaps among more than 32 people is not checked, so a zap of
  it is not listed once the post is here (one such post, split 80 ways, was among the
  real receipts).
- A missing event's receipts name at most 32 people to ask, and all missing events
  together 128, so junk receipts can delay the check of a zap whose event is gone.
- Rows appear only after the recipient's provider is discovered and the
  receipt checked; receipts far from the reading position wait until read near.
- The total covers the rows in the loaded window, not a time range.
- Public relays may cap or omit kind 9735 history; the flow shows what the
  read relays send, not the whole network.
