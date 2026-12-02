#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
export PATH="$HOME/.cargo/bin:$PATH"
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
node scripts/check-napplet-artifacts.mjs
pnpm check:repo
pnpm --dir web exec biome check . --diagnostic-level=error
pnpm --dir web build:real
node web/scripts/smoke-sync.mjs --timer
