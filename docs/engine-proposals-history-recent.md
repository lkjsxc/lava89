# Recent earlier engine proposals

## Purpose
Historical contract notes continued from [earlier engine proposals](engine-proposals-history.md).

## Nostr Wallet Connect (2026-12-01)
- Protocol 25 adds `Action.wallet.connect {as,uri}`, admitted only for the active signing account.
- `Action.wallet.disconnect {as}` drops the active account's saved wallet and revokes its pending Worker requests.
- `Action.wallet.balance {as}` requests a bounded balance refresh when the wallet advertised it.
- `Action.wallet.pay {as,requestId,paymentHash}` consumes a live invoice grant owned by this client and account.
- `Account.wallet? {name,canBalance,balanceMsat?}` exposes the display name and observed balance.
- `Failure.code` adds `wallet-unavailable`, `wallet-refused` and `wallet-uncertain`.
- `zap.close {req}` also cancels an owned connected-wallet payment request.

## Attribution and reposts (2026-12-02)
- `Author.followed?` (2026-12-02) indicates whether the reader follows this person. Absence means unknown. The engine uses its held follow list.
  `shared/attribution.ts` names the most recent followed actor when available and otherwise names the most recent actor.
- `ActivityQuery.reposters` reads finite direct kind-6/16 repost pages; `ReposterRow.act` names the exact event.

## Relay sync (2026-12-02)
- Relay sync adds `SyncRequest`, `SyncCancel`, `SyncResult`, and page-bound `SyncSigner`/`SyncSignerReply`; see [sync](sync.md).

## Sound hints (2026-12-04)
- Additive `sound.live {id,note,accounts}` reports first verified arrivals after current live wire EOSE; no extra wants.
