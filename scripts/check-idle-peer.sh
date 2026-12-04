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
pnpm --dir web exec vitest run tests/sync-revisions.test.ts tests/tab-dup.test.ts
pnpm --dir web build:real
for mode in visible hidden hidden-read; do
  node web/scripts/smoke-sync.mjs --idle-peer="$mode"
done
node web/scripts/smoke-sync.mjs
