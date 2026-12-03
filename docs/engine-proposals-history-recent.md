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

## Articles (2026-11-29)
- Protocol 19: `NoteRow.article?` carries a kind 30023 row's parsed article, or the reader's own kind 30024 draft; its `segments` are empty.
- `Article {identifier,address,title,summary?,image?,publishedAt?,topics,chars,blocks,source?,draft?}`; `source` only on own rows.
- `ArticleBlock` kinds: heading, paragraph, quote, list (`start?`, `checks?`), code (`lang?`), media, rule, table.
- Text segments add optional `mark` (1 emphasis, 2 strong, 3 both), `code` and `strike`; raw HTML stays literal text.
- `Draft.longForm` adds `summary?`, `image?` (http or https), `publishedAt?`, `topics?` (at most 12) and `draft?` (kind 30024).
- `ToEngine.article.preview {req,markdown}` is answered once by `FromEngine.article.preview {req,blocks,chars}`.
- Top-level blocks in `article.preview` carry an optional one-based `line` (first source line); published rows and nested blocks are unchanged.
- Kind 30023 joins the Home, relay and profile Posts feeds; kind 30024 is in no feed, only the author's own profile Articles.
- Home query with `show: "articles"`: NIP-23 by follows, ordinary windows. Parser limits: [articles-engine.md](articles-engine.md).
