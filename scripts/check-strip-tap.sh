#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
export PATH="$HOME/.cargo/bin:$PATH"
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
scratch=$(mktemp -d /tmp/lava89-strip-tap-XXXXXX)
trap 'rm -rf -- "$scratch"' EXIT
export TMPDIR="$scratch"
pnpm --dir web exec vitest run --maxWorkers=4 tests/mock-worker-start.test.ts tests/tab-grab.test.ts tests/strip-reveal.test.ts tests/strip-double-press.test.ts tests/layout-zoom.test.ts tests/vertical-tabs.test.ts
pnpm --dir web build:real
node web/scripts/smoke-strip-tap.mjs
# Keep the existing grab, reorder and swipe fixtures on their usual mock build.
cd web
pnpm build
node scripts/smoke-tab-grab.mjs
LAVA89_TAB_ORDER_CASE= node scripts/smoke-tab-order.mjs
node scripts/smoke-tab-swipe.mjs
