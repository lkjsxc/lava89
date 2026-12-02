#!/bin/sh
# Owner polish gate (2026-12-02): one-row reactions, long names and NIP-05, bounded @mentions and picker rows, the
# profile's Their Home only in its menu, a 24-hour-only Clock. Browser checks at 390 and 1440 px, light and dark,
# on the mock-engine build; then the signed napplet manifest, types and lint.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
if [ -z "${LAVA89_CHROME:-}" ]; then
  LAVA89_CHROME=$(ls -d "$HOME"/.cache/ms-playwright/chromium-*/chrome-linux64/chrome 2>/dev/null | sort | tail -n 1)
  export LAVA89_CHROME
fi
scratch=$(mktemp -d /tmp/lava89-polish-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
node scripts/check-napplet-artifacts.mjs
cd web
node scripts/build.ts
node scripts/check-owner-polish.mjs
node scripts/test-clock-hands.mjs
node_modules/.bin/tsc -p .
node_modules/.bin/biome check . --diagnostic-level=error
cd ..
pnpm check:repo
git diff --quiet
