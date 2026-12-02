# lava89-tabs-ui

Sheet: `sheet.png` (rows: bar, tile head, tile menu, New tab, Napplets; columns: before/after at 1440x900, before/after at 390x844).

## What moved where
- Bar: New tab ("+") joins search and Post (order + / search / Post / account); opens New tab in the focused tile.
  Under 400px the name shows its mark only (44px target) so chips keep room at 360px.
- Tile head: "+" is gone. Wide (>=760px): "...", Maximize, Collapse. Narrow: "..." and tabs only.
- Tile menu: New tab first; narrow adds Maximize/Show all tiles and Collapse/Expand as items 2-3.
- New tab: one Napplets row (hint = saved count). Napplet Home (tab `napplets`): saved, then catalog, filter,
  paste field, cards with About (lava89's own napplets load their manifest on About).

## Vertical tabs (owner follow-up, item 14; lead design 12:30)
Tile menu item 2: checked "Vertical tabs" (縦タブ), per tile, saved in the layout (`vtabs` on the pane). 168px column at
the tile's left, close on hover/focus, active edge in indigo; under 520px a 44px rail of first letters (title as
tooltip/name). Drag-reorder inside the column and drops between tiles work (`insertAtColumn`). Captures:
vertical-sheet.png (1440 and 390, en/ja, off/on). Tests: tests/vertical-tabs.test.ts (per-tile persistence, column
insertion), smoke-zoom (stacking, other tile unchanged, reload). The rail shows one glyph per tab (wm/tab-mark.ts: the kind's icon, else the first letter; rail-glyphs.png, 1440 column
next to the 390 rail). Profile-scoped tabs (their Home, profile, following, followers) show the person's round face, a letter in their colour until a picture loads. Not done: long-press title (tooltip only).

## Copy
| key | en | ja |
|---|---|---|
| napplets.home | Napplet Home | ナプレットホーム |
| napplets.hint | Saved napplets and signed programs to try | 保存したナプレットと署名済みのプログラム |
| napplets.saved | {n} saved | 保存済み {n} 件 |
| napplets.filter | Filter napplets by name, author or words | 名前・作者・言葉でナプレットを絞り込み |
| napplets.savedSection / catalogSection | Saved / Catalog | 保存済み / カタログ |
| pane.tabsColumn | Vertical tabs (checked) | 縦タブ |
| pane.fill.item / pane.unfill.item | Maximize tile / Show all tiles | タイルを最大化 / すべてのタイルを表示 |
Japanese keeps the existing 「ナプレット」; 「ナプレットホーム」 mirrors "Home" (ホーム) used elsewhere.

## Checks
`pnpm check`, vitest (new tests/pane-menu.test.ts), `node scripts/smoke.ts`, smoke-phone-fields, smoke-bar-bottom,
smoke-note-layout pass locally. Real-engine napplet smokes (captures, workspace, retention, moves, linked-feed,
deep-links) were re-pointed at the new paths but not run locally; the train runs them.
Final hand-in id (committed check scripts/check-tabs-ui.sh): 01796182245471084149-10ea512d5d5d4974bd184f2c02c3f658 (30c23671); earlier ids superseded.
