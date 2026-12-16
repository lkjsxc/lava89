# Workspace

## Purpose

The tiled workspace: layout, opening and closing tabs, gestures, keys and saving.
The [window manager](frontend.md) in `web/src/wm/` uses the private [lava89-tiles](../tiles/README.md)
workspace package for the layout model, parsing, presentation and geometry. `crates/lava89-core` still has an older Rust layout model (`layout/`,
`navigation.rs`, `sizes.rs`, `spaces.rs`) with its own tests; the web app does not use it, and its
numbers (64 history entries, 32 snapshots, 160 px floors) do not describe the app.

## Layout

A layout is a tree of splits (row or column, with weights) and tiles; each tile holds a strip of tabs
(`tiles/src/layout.ts`). Closing the last tab of a tile removes the tile; the last remaining tile becomes a
New tab page.

## Opening and closing tabs

A link opens a tab in the same tile, right after the current one; Shift splits it off to the right,
and a middle-click opens it behind (`wm/open-tab.ts`). Nothing opens in another tile by itself.
Closing a tab still in front brings back the tab it was opened from. Double-clicking empty strip
space opens a new tab. A middle-click on a tab closes it.

Closed tabs can be opened again as they were, with Alt+Shift+T or the tile menu's Reopen
(`wm/closed.ts`). Each workspace keeps the last 20 tabs closed one by one and up to 100 put away by
resets; the list is stored on the device, so a reload keeps it.

## Gestures

- Drag a tab onto a tile edge to split, onto its body to stack, along a strip to reorder; a preview
  shows the drop (`wm/tab-drag.ts`).
- Drag the gap between tiles to resize live; the weights are saved on release. A tile keeps at
  least 120 px when space permits (`wm/resize.ts` and `tiles/src/resize.ts`).
- The tile menu has New tab, Fill or Restore, Fold or Unfold (narrow screens), Tabs in a column,
  Reopen and Close (`wm/pane-menu.ts`).

## Keys

The source of truth is `KEYS` in `web/src/shared/keys.ts`; `?` shows them all in the app.

| Keys | Action |
| --- | --- |
| Alt+Shift+1..9 | workspace |
| Alt+Shift+Left/Right | previous, next tab |
| Alt+Shift+Up/Down | previous, next tile |
| Alt+Shift+Enter | send the tab to the next tile |
| Alt+Shift+N | new tab |
| X or Alt+Shift+W | close tab |
| O | tab search |
| Alt+Shift+T | reopen a closed tab |
| Alt+Shift+F, Escape | fill the tile, restore |
| G then H / N / B | Home, Notifications, Bookmarks |
| Alt+Shift+M | Messages |
| N, F | compose, link hints |

In a feed: J/K or the arrow keys move between notes, `[` and `]` step newer and older in time,
Backspace goes back in time, `/` filters. On a note: Enter opens the thread, U the profile, R replies,
L likes, E reacts, T reposts, B bookmarks, M opens the media, A the moment. Mod+Enter sends a post.

## Narrow screens

Under 760 px (`wm/presets.ts`, `wm/narrow.ts`) the layout keeps its splits. The phone preset is one
tile over the Post tab folded to its bar (0.6 / 0.4); tile heads keep only their menu. Tabs narrow to
88 px, then scroll. The bar holds the name menu, workspace numbers, the offline mark, +, search, the
Post pen and the account. It sits at the bottom; Settings can move it to the top.

## Saving

Layouts are saved on the device (`shared/storage.ts`, localStorage under the `lkjstr:` prefix): one
key per workspace layout (`layout:<family>`, then `layout:<family>:N` from workspace 2) and
`layout:<family>:spaces` for the selected one (`shared/layout-store.ts`). Visitors have their own
family, and wide and phone screens keep separate layouts (`wm/layout-scope.ts`). Each
change is written at once; a divider drag is written on release. Saved layouts are repaired and
migrated on load (`wm/layout-migration.ts`). Other browser tabs of the same origin follow each key's
change (`wm/store.ts`); identical writes are ignored.

## Nine workspaces

Numbered chips follow the name in the top bar, also on phones; a bar too narrow for them hides them,
and Alt+Shift+1..9 still switch (`wm/spaces-bar.ts`). Workspace 1 starts with the Home preset; the
others start with one New tab (`wm/presets.ts`). The caches and the engine are shared; layouts are
separate. A switch mounts the views of the new workspace again, and hidden views release their reads.

## Size limits

Every tile is a size-query container (`@container pane`), so notes, settings and relay rows adapt to
the tile, not the window. Settings stores tab width and scale per device.
