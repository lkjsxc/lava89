#!/bin/sh
# On a phone act row the actor's name keeps its room (lead, 2026-12-03). Browser checks at 390 and 1440 px, light and
# dark, English and Japanese, on the mock-engine build; the previous slice's act-id publish/Undo checks; Vitest, types, lint.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
if [ -z "${LAVA89_CHROME:-}" ]; then
  LAVA89_CHROME=$(ls -d "$HOME"/.cache/ms-playwright/chromium-*/chrome-linux64/chrome 2>/dev/null | sort | tail -n 1)
  export LAVA89_CHROME
fi
scratch=$(mktemp -d /tmp/lava89-actnames-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
cd web
node scripts/build.ts
node scripts/check-act-row-names.mjs
node scripts/check-act-on-acts.mjs
node_modules/.bin/vitest run tests/act-controls.test.ts tests/acts-ui.test.ts tests/reactions-ui.test.ts tests/ui.test.ts
node_modules/.bin/tsc -p .
node_modules/.bin/biome check . --diagnostic-level=error
cd ..
pnpm check:repo
git diff --quiet
