# lava89-post-ui: phone composer, pin confirmation, "Alice and N others" (2026-12-02)

## Decisions
- **Attribution** (`shared/attribution.ts`): two or more actors read as one name plus a count. The name is the most recent
  actor with `Author.followed`, else the most recent. The count covers sent actors plus `others`. Applied to reposts
  (note context), notifications and the profile's "Followed by". One actor is unchanged. `Author.followed?` is a new
  optional field (docs/engine-proposals.md); the real engine does not fill it yet, so until then the most recent actor is
  named. Engine follow-up for the data owner.
- **Pin/Unpin ask first** (`views/confirm-sheet.ts`, the install sheet's face). Cancel has focus. A press that cannot act
  (signed out, public key) asks nothing and says why, as before. Pin already existed on own kind-1 notes, so nothing was added.
- **Phone Post layer** (`wm/post-layer.ts`, width under 760px). Pressing the folded Post bar, its tab or the top bar's Post
  opens the Post tab's own view as a full-screen layer, so the draft is the tab's draft. It closes on the first accepting
  relay (compose dispatches `lava89-posted`). The chevron or Escape closes it and keeps the draft. Height follows
  `visualViewport`. Maximize and wide screens are unchanged.
- **Send always reachable** (`ui/post.css`): the Post tab's action bar is sticky at the bottom and ordered last, with
  status lines above it. This fixes short wide tiles too.

## Copy
| key | en | ja |
|---|---|---|
| ctx.other / ctx.others | and 1 other / and {n} others | ほか1人 / ほか{n}人 |
| pin.ask | Pin this note to your profile? | このノートをプロフィールにピン留めしますか？ |
| unpin.ask | Unpin this note from your profile? | このノートのピン留めを外しますか？ |
| buttons | Pin / Unpin, Cancel | ピン留め / ピン留めを外す, キャンセル |
| post.close | Back (the draft stays) | 戻る（下書きは残ります） |

The brief's 「固定する」 became 「ピン留め」 to match the existing menu words.

## Checks
- Tests: attribution en/ja and followed rule, pin confirm and cancel (en and ja), publish-then-close, close-keeps-draft and
  visualViewport on the mock engine (`tests/post-layer.test.ts`).
- `pnpm check` ok. New smoke `scripts/smoke-post-layer.mjs` (in the chain) covers 390x844, 390x500, the short wide
  tile, pin confirm and an attribution row in en and ja. smoke-bar-bottom was updated for the layer.
- Not tested: a real phone keyboard; the viewport resize stands in for visualViewport.
- Captures: `captures/`, contact sheet `sheet.png`.

## Hand-in
see crew send to lead
