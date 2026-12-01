# lava89: phone bar at the bottom by default (owner, 2026-12-02)

## What moved where
- The bar (lava89 name menu, workspace chips, tab search, Post, account) is the frame's last row on a phone
  (max-width 480px, the width its phone layout already used). Tablet and desktop are unchanged (top, 38px).
- Setting `barAt` (bottom | top, default bottom), Settings > Layout: "Bar position (phone)" / 「バーの位置(スマホ)」,
  stored with the other settings (a default is not stored), applied at once without reload. Strings in en and ja.
  The row always shows; its text says it only affects phones.
- `host.ts` owns the decision (`bar-bottom` class on `.app`, re-evaluated on resize); CSS and popovers read the class.
- Inset: the frame already pads env(safe-area-inset-bottom); at the bottom the bar sits above it (standalone mode
  keeps that padding too, and the views drop their own inset padding since the bar now covers it).
- Other bottom UI: tiles, toasts (inside the stage) and the collapsed Post bar all end above the bar, so nothing
  overlaps. Keyboard: the bar stays in the layout flow, never floats; iOS keyboard simply covers it, a resizing
  viewport (Android) carries it above the keyboard.
- Targets: bar 48px; name, search, Post, account and each workspace chip are 44x44 (chips keep a 28px pill drawn
  inside a 44px box). At 360px only about two chips show; the row scrolls with its fade, as before.
- Menus and tab search rise from the bar (anchored by their bottom edge, so a growing list grows upward).
- docs/design.md: one rule sentence added, bar height line updated. Old "390px top bar fits all nine chips" check
  rewritten to "controls inside, chips scroll"; smoke-mobile's Post-at-bottom check follows the bar's top edge.

## Tests
- New `web/scripts/smoke-bar-bottom.mjs` (in `pnpm smoke`, or `pnpm smoke:bar`): Chromium touch at 390x844 and
  360x780, viewport-fit=cover with a simulated 34px bottom inset (CDP setSafeAreaInsetsOverride). Covers: fresh
  profile bottom, nothing stored, bar above the inset, every control >=44px/uncovered, every control activates,
  menus rise, Settings top and back with no reload, both survive reload, 481/768/1280px stay on top, shrunk
  viewport (keyboard) state.
- `pnpm check` ok; `pnpm smoke` chain all ok (run in pieces; wasm-bindgen pinned 0.2.122 via the wasm-bindgen override).
- Not tested: a real iOS home indicator or software keyboard (inset and keyboard are emulated).

## Captures
`reports/lava89-bar-bottom/captures/` (390x844 and 360x780: default-bottom, phone-top, settings-row, bar-menu,
compose-keyboard) and `sheet.png`.

## Hand-in
