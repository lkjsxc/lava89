#!/bin/sh
# Referenced posts show as posts. Native engine tests for the resolved target, Vitest for the render decision, and
# the mock-engine browser scenes (390 and 1440 and 1024 px, light and dark, both languages) that assert the page.
# The train runs it in a fresh checkout without node_modules.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export PATH="$HOME/.cargo/bin:$PATH"
CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4 cargo test -p lava89-core --lib reference_cards
scratch=$(mktemp -d /tmp/lava89-refcards-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
cd web
pnpm exec vitest run tests/reference-post.test.ts tests/reference-cards.test.ts tests/followed-articles.test.ts
node scripts/build.ts
LAVA89_SHOTS_DIR="$scratch/shots" node scripts/shots.ts --scenes=refs-article,refs-bound,refs-more,refs-open
