#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
export CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
cargo test -q -p lava89-core --lib engine::sync::tests
pnpm --dir tiles exec vitest run
pnpm --dir web exec vitest run tests/sync-devices.test.ts tests/sync-commit.test.ts tests/sync-edits.test.ts \
  tests/sync-revisions.test.ts tests/tab-defaults.test.ts tests/tab-dup.test.ts tests/wm-store.test.ts \
  tests/worker-startup.test.ts
pnpm --dir web build:real
node web/scripts/smoke-sync.mjs
node web/scripts/smoke-sync.mjs --wm-gestures
node web/scripts/smoke-sync.mjs --wm-gestures --layout-phone
LKJSTR_SMOKE_DIST="$PWD/dist" node web/scripts/smoke-engine-trap.mjs shared fallback
