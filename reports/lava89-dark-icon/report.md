# lava89 — dark launcher icon

## Scope

The existing dark lava mark (`static/icon-dark.svg`) is now the only visual icon across light and dark themes; `static/icon.svg` uses the same mark. Its inner field is `#3e231e`, outlined in warm amber. The web manifest, Android launcher background and Android vector foreground use that palette.

Updated assets:

- `static/`: main SVG, 192/512 PNGs, maskable PNG (full-bleed dark with 80% circular safe zone), Apple touch icon, multi-resolution favicon, manifest and both installation screenshot icons.
- `desktop/icons/`: 512 PNG, Windows ICO at six sizes, macOS ICNS.
- `desktop/gen/android/app/src/main/`: adaptive vector foreground/background, background colour, default and round launcher PNGs, density-specific foreground PNGs (`mdpi` to `xxxhdpi`), and round launcher manifest declaration.
- `web/src/ui/ui.css`: one `icon.svg` source in both themes; no old theme-dependent icon override.
- `docs/design.md`: dark launcher palette is documented.

## Visual acceptance

- `reports/lava89-dark-icon/preview.png` — 16, 32, 48, 96, 192 and 512 px on both light and dark wallpapers; 60 px circular Android and rounded iOS masks (plus 3× zoom), simulated phone launcher context with neighbouring generic icons.
- `reports/lava89-dark-icon/home-screen.png` — separate simulated home-screen image, not an actual phone capture.

## Verification

- PASS: exact equality between `static/icon.svg` and `static/icon-dark.svg`.
- PASS: PNG/ICO/ICNS dimensions and formats, manifest palette and Android XML parsing.
- PASS: web maskable brand pixels stay within the central 80% circle; Android adaptive foreground stays inside its 66 dp circle.
- PASS: `pnpm --dir web check` (after installing frozen offline root and web dependencies).
- PASS: `pnpm --dir web build`; the built shell copies `icon.svg` and `icon-maskable.png` byte-for-byte.
- PASS: `git diff --check`.
- PARTIAL: `pnpm --dir web smoke` passed its build, WebKit iPhone 13 phone-fields/rail check and Chromium + WebKit feed-overlap check. The broad `smoke.ts` phase was stopped after running without a verdict; this does not establish a full smoke pass. The release train will run its own full browser gate.

## Release hand-in

- Branch: `work/lava89-dark-icon-20261201` from `origin/main`.
- Hand-in ID: to be assigned by `scripts/ship.sh --hand-in` after the verified commit.
- Live release ID: pending the asynchronous release train; no claim of deployment yet.
- Native release tag: pending the release train's `v0.4.x` publication.
- Release URL: pending tagged release (`https://github.com/lkjsxc/lava89/releases`).

The worker hands in through the release train, never directly pushes main, and does not wait for installer CI. Train notices will provide the published release ID and tag after shipping.
