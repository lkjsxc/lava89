# lava89 — launcher masks without the inner frame

## Scope

The approved dark icon remains framed on web (`static/icon.svg` and `static/icon-dark.svg`), favicon, Windows, macOS, and the legacy Android square icon. This follow-up changes only launcher surfaces that add their own masks. All variants use the same two original lava paths on `#3e231e`, now with no amber frame or inner rounded box on:

- PWA `static/icon-maskable.png` (source `static/icon-maskable.svg`): full-bleed dark field, lava mark within the central 80% circle.
- `static/apple-touch-icon.png` (source `static/icon-touch.svg`): full-bleed dark field, lava mark approximately 80% of the square for iOS rounding.
- Android adaptive foreground: both vector `res/drawable-v24/ic_launcher_foreground.xml` and density bitmaps at `mipmap-{mdpi,hdpi,xhdpi,xxhdpi,xxxhdpi}/ic_launcher_foreground.png`. Only the two lava shapes are painted over the unchanged, dark full-bleed Android background. Shapes fit the central 66/108 dp safe circle.
- Android legacy round `ic_launcher_round.png` at the same five densities: full dark circular field and enlarged unframed mark within the round icon's central 80% safe circle.

The icon guidance in `docs/design.md` now distinguishes framed icons from OS-masked launcher icons. The PWA manifest still advertises its existing `purpose: maskable` PNG. There is no additional framed icon nested inside any masked asset.

## Visual acceptance

- `reports/lava89-icon-masks/preview.png`: the approved dark-icon sheet's two upper framed-icon panels are preserved; the lower mask panel shows **Android circle, PWA squircle and iOS rounded** at actual 60 px and at 3× zoom; the lower-right phone home screen shows the new touch icon.
- `reports/lava89-icon-masks/home-screen.png`: corresponding 480×860 simulated home-screen capture. This is a mockup, not a device screenshot.
- The orange blob and dot retain their original paths, palette and proportions. Only their placement/scale changes for the platform mask. Raster core-salmon area versus the preceding dark-icon assets: PWA **2.09×**, Apple **1.62×**, Android adaptive foreground (xxxhdpi) **2.33×**, Android round (xxxhdpi) **1.98×** (pixel counts measured with a common salmon-colour threshold).

## Verification

- PASS: PNG dimensions and formats, Android vector/background XML parsing, web manifest metadata, SVG source geometry and absence of nested frame fills.
- PASS: PWA coloured pixels' maximum radius **197.5 px** (central 80%-circle allowance **204.8 px**) on the 512 px canvas.
- PASS: Android foreground alpha fits the centre 66/108 circle at all five densities; maximum radius **129.13 px** against **132 px** allowance at xxxhdpi. The Android round PNGs' lava pigment also stays in the central 80% circle at all densities.
- PASS: unchanged framed SVG, web/desktop PNG, ICO and ICNS bytes compared to approved `5852c472`.
- PASS: `pnpm --dir web check` (`ok check`), `pnpm --dir web build` (`ok build`); built `dist/` maskable and Apple PNG copies match `static/` byte-for-byte.
- PASS: 1600×1590 mask preview sheet and 480×860 phone mockup generated and visually inspected, and `git diff --check`.
- Not run: native Android/iOS installer builds and full browser smoke; the release train owns the release browser and native installer gates. The icon captures are simulations, not on-device claims.

## Release hand-in

- Branch `work/lava89-icon-masks-20261201`, based on dark-icon commit `5852c472` (which in turn descends from `origin/main` at worktree creation).
- The release-train hand-in ID is assigned by `scripts/ship.sh --hand-in` after the clean commit and sent directly to lead; no claim of live deployment or installer publication.
- The approved dark-icon worker's existing release hand-in is not replaced; this mask follow-up is composed on top of it so it can merge without a divergent duplicate dark-icon history.
