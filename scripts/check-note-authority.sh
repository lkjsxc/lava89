#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=2 RUST_TEST_THREADS=2
export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}"
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
    export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
cargo test --locked -q -p lava89-core --test engine_account_storage_test
sh scripts/check-note-checkpoint.sh
if [ -z "${LKJSTR_SMOKE_DIST:-}" ]; then
    pnpm install --frozen-lockfile
    pnpm --dir web install --frozen-lockfile
    pnpm --dir web build:real
fi
node web/scripts/smoke-note-authority.mjs "${LKJSTR_SMOKE_DIST:-dist}"
