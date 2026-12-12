#!/bin/sh
# Fast gate for the Clock napplet with its timers and alarms: signed manifest/artifact hashes, hand angles at a
# controlled time, timer and alarm behaviour tests, and the web type check plus lint of the touched files.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
if [ -z "${LAVA89_CHROME:-}" ]; then
  LAVA89_CHROME=$(ls -d "$HOME"/.cache/ms-playwright/chromium-*/chrome-linux64/chrome 2>/dev/null | sort | tail -n 1)
  export LAVA89_CHROME
fi
node scripts/check-napplet-artifacts.mjs
cd web
node scripts/test-clock-hands.mjs
node scripts/test-timer-napplet.mjs
node_modules/.bin/tsc -p .
node_modules/.bin/biome check scripts/build.ts scripts/test-clock-hands.mjs src/napplets/napplet-catalog.ts src/shared/strings-en.ts src/shared/strings-ja.ts
cd ..
git diff --quiet
