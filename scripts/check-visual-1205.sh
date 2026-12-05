#!/bin/sh
# No floating time beside the scrollbar, the version one press away, a cancelled signature said once.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
node web/scripts/check.ts --static-only
pnpm --dir web exec tsc --noEmit
pnpm --dir web exec biome check . --diagnostic-level=error
pnpm --dir web exec vitest run --maxWorkers=4 tests/ui.test.ts tests/time-rail.test.ts tests/time-rail-tail.test.ts tests/time-rail-labels.test.ts tests/time-seek.test.ts tests/time-days.test.ts tests/dm-rail.test.ts tests/feed-place.test.ts tests/compose-pending.test.ts tests/settings-search.test.ts
pnpm --dir web build:real
scratch=$(mktemp -d /tmp/l89-visual-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
TMPDIR="$scratch" node web/scripts/check-visual-1205.mjs
