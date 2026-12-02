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
pnpm --dir web build:real
node web/scripts/smoke-sync.mjs
