#!/bin/sh
# Note references (owner, 2026-12-03): quotes stand where they were written (05:12) and no reference says "Note · Name"
# (04:59). Native tests for Quote.place and the labels, Vitest for the reading order, the browser check at 390 and
# 1440 px light and dark on the mock-engine build, and the article reference scenes. The train runs it in a fresh
# checkout without node_modules.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export PATH="$HOME/.cargo/bin:$PATH"
CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4 cargo test -p lava89-core --lib -- reference_cards wire::references::tests
if [ -z "${LAVA89_CHROME:-}" ]; then
  LAVA89_CHROME=$(ls -d "$HOME"/.cache/ms-playwright/chromium-*/chrome-linux64/chrome 2>/dev/null | sort | tail -n 1)
  export LAVA89_CHROME
fi
scratch=$(mktemp -d /tmp/lava89-noterefs-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
cd web
node_modules/.bin/vitest run tests/reading-order.test.ts tests/reference-cards.test.ts tests/reference-post.test.ts \
  tests/note-quote.test.ts tests/draft-row.test.ts tests/ui.test.ts
node scripts/build.ts
node scripts/check-note-refs.mjs --out="$scratch/shots"
LAVA89_SHOTS_DIR="$scratch/refs" node scripts/shots.ts --scenes=refs-article,refs-more
node_modules/.bin/tsc -p .
node_modules/.bin/biome check . --diagnostic-level=error
cd ..
pnpm check:repo
git diff --quiet
