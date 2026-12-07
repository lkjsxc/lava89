#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
export CARGO_BUILD_JOBS=2 RUST_TEST_THREADS=2
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
nice -n 19 pnpm --dir web build:real
node web/scripts/check-reaction-settlement.mjs
