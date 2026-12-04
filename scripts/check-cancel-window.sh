#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
export CARGO_HOME="${CARGO_HOME:-$PWD/tmp/cargo-home}"
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
    export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
mkdir -p tmp/temp
scratch=$(mktemp -d "$PWD/tmp/temp/aw-XXXXXX")
trap 'rm -rf "$scratch"' EXIT
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
cargo test -q -p lava89-core --lib engine::action_window::tests
pnpm --dir web exec vitest run --maxWorkers=4 tests/cancel-window.test.ts
pnpm --dir web build:real
TMPDIR="$scratch" node web/scripts/check-cancel-window.mjs
