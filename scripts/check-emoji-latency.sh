#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
export CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
scratch=$(mktemp -d /tmp/lava89-perf-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
unset LAVA89_SESSION_CYCLES
cargo test -q -p lava89-core --test engine_emoji_history_network_test
pnpm --dir web build:real
cargo build -q -p lava89-core --example engine-fixtures --example engine-bunker
LKJSTR_SMOKE_DIST="$PWD/dist" LAVA89_PREBUILT_FIXTURES=1 node web/scripts/smoke-emoji-latency.mjs
