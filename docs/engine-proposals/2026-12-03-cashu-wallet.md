# Native Cashu wallet (2026-12-03)

## Purpose

- Protocol 27: optional native account-bound `wallet.watch` / `wallet.close` / `wallet.command`, returning `wallet.state`; no secret or proof fields.
  Contract in `web/src/engine/wallet-types.ts`, mock states in `mock/wallet-fixtures.ts`.
- Protocol 27 setup: `wallet.command` setup preflights the proposed mints and write routes. The operation returns
  `awaiting-trust` and `setupPreview`; repeat setup with its one-use `confirm` token to authorize signing and publication.
- Optional `setupRelays`, `setupMints`, `setupProgress`, incoming `author` and operation `event` project the UI steps.
- Protocol 27 redemption: optional `incoming` rows and `operations[].journal` expose discovery and durable recovery.
  Explicit `redeem` takes the nutzap event ID; `retry` takes the journal operation ID. See [wallet receive](../wallet-receive.md).
- Protocol 27 deposit/check/send/nutzap-quote: payment and eligibility projections, fee cap, sendTarget, history. See [wallet send](../wallet-send.md).
- Napplet reactions use verified coordinate targets; raw applet rows project canonical keys; note rows add optional `napplet`.
- `link.check` accepts route `t` for portable tab links; see [public deep links](../public-deep-links.md).
