#!/bin/sh
# Post and act rows (owner, 2026-12-03): act rows start at the edge with ⋯ last and opening the act, the quick
# reaction, the nested-context cut line and the reply notification's parent. Browser checks at 390 and 1440 px, light
# and dark, on the mock-engine build (act ids and emoji via the mock act log); then Vitest, types, lint and repo rules.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
if [ -z "${LAVA89_CHROME:-}" ]; then
  LAVA89_CHROME=$(ls -d "$HOME"/.cache/ms-playwright/chromium-*/chrome-linux64/chrome 2>/dev/null | sort | tail -n 1)
  export LAVA89_CHROME
fi
scratch=$(mktemp -d /tmp/lava89-postrow-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
cd web
node scripts/build.ts
node scripts/check-post-row-ui.mjs --out="$scratch/shots"
node scripts/check-act-on-acts.mjs --out="$scratch/acts"
node scripts/check-act-row-names.mjs --out="$scratch/names"
node_modules/.bin/vitest run tests/post-row-ui.test.ts tests/note-id.test.ts tests/act-controls.test.ts \
  tests/acts-ui.test.ts tests/acts-mock.test.ts tests/reactions-ui.test.ts tests/reply-parent-ui.test.ts \
  tests/note-quote.test.ts tests/zap-counts.test.ts tests/ui.test.ts
node_modules/.bin/tsc -p .
node_modules/.bin/biome check . --diagnostic-level=error
cd ..
pnpm check:repo
git diff --quiet
