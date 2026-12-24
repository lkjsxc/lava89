#!/bin/sh
# External post cards (owner, 2026-12-03): x.com and twitter.com links draw as post cards in every state. Browser check
# on the mock-engine build at 390 and 1440 px, light and dark, English and Japanese; then Vitest, types, lint, repo rules.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
if [ -z "${LAVA89_CHROME:-}" ]; then
  LAVA89_CHROME=$(ls -d "$HOME"/.cache/ms-playwright/chromium-*/chrome-linux64/chrome 2>/dev/null | sort | tail -n 1)
  export LAVA89_CHROME
fi
scratch=$(mktemp -d /tmp/lava89-xembed-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
cd web
node scripts/build.ts
node scripts/check-x-embed-ui.mjs --out="$scratch/shots"
node_modules/.bin/vitest run tests/ui.test.ts tests/note-quote.test.ts tests/post-row-ui.test.ts tests/post-card-media.test.ts tests/x-text.test.ts tests/x-frame.test.ts
node_modules/.bin/tsc -p .
node_modules/.bin/biome check . --diagnostic-level=error
cd ..
pnpm check:repo
git diff --quiet
