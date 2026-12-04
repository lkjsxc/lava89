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
cargo test -q -p lava89-core --lib engine::sync::
cargo test -q -p lava89-core --test engine_reaction_staging_test
pnpm --dir web exec vitest run tests/sync-revisions.test.ts tests/tap-guard.test.ts
pnpm --dir web build:real
node web/scripts/smoke-wm-post-actions.mjs
node web/scripts/smoke-wm-post-actions.mjs --layout-phone
node web/scripts/smoke-sync.mjs --wm-gestures
node web/scripts/smoke-sync.mjs --wm-gestures --layout-phone
node web/scripts/smoke-sync.mjs --resize-sync
node web/scripts/smoke-sync.mjs --resize-sync --layout-phone
