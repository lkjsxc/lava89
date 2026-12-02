# lava89-tabs-ui

Sheet: `sheet.png` (rows: bar, tile head, tile menu, New tab, Napplets; columns: before/after at 1440x900, before/after at 390x844).

## What moved where
- Bar: New tab ("+") joins search and Post (order + / search / Post / account); opens New tab in the focused tile.
  Under 400px the name shows its mark only (44px target) so chips keep room at 360px.
- Tile head: "+" is gone. Wide (>=760px): "...", Maximize, Collapse. Narrow: "..." and tabs only.
- Tile menu: New tab first; narrow adds Maximize/Show all tiles and Collapse/Expand as items 2-3.
- New tab: one Napplets row (hint = saved count). Napplet Home (tab `napplets`): saved, then catalog, filter,
  paste field, cards with About (lava89's own napplets load their manifest on About).

## Copy
| key | en | ja |
|---|---|---|
| napplets.home | Napplet Home | ナプレットホーム |
| napplets.hint | Saved napplets and signed programs to try | 保存したナプレットと署名済みのプログラム |
| napplets.saved | {n} saved | 保存済み {n} 件 |
| napplets.filter | Filter napplets by name, author or words | 名前・作者・言葉でナプレットを絞り込み |
| napplets.savedSection / catalogSection | Saved / Catalog | 保存済み / カタログ |
| pane.fill.item / pane.unfill.item | Maximize tile / Show all tiles | タイルを最大化 / すべてのタイルを表示 |
Japanese keeps the existing 「ナプレット」; 「ナプレットホーム」 mirrors "Home" (ホーム) used elsewhere.

## Checks
`pnpm check`, vitest (new tests/pane-menu.test.ts), `node scripts/smoke.ts`, smoke-phone-fields, smoke-bar-bottom,
smoke-note-layout pass locally. Real-engine napplet smokes (captures, workspace, retention, moves, linked-feed,
deep-links) were re-pointed at the new paths but not run locally; the train runs them.
Hand-in id: 01796181276151487478-63f5703d053443dcbc923ec5b524b0ae (60075c66).
