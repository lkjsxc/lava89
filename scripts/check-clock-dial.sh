#!/bin/sh
# Clock dial gate (owner, 2026-12-03): date and weekday legibility, the hands test, the signed manifest hashes, types and lint.
# The clock manifest in napplets/manifests.json must be signed for the current napplets/clock.html first.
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
node scripts/check-clock-legible.mjs
node scripts/test-clock-hands.mjs
node_modules/.bin/tsc -p .
node_modules/.bin/biome check . --diagnostic-level=error
cd ..
pnpm check:repo
git diff --quiet
