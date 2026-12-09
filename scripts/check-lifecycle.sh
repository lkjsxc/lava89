#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
scratch=$(mktemp -d /tmp/lava89-life-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
cargo test -q -p lava89-core --test engine_relay_wake_test --test engine_network_test
node --test scripts/engine-transport-history.test.mjs scripts/engine-transport-freeze.test.mjs scripts/engine-transport-stop.test.mjs
pnpm --dir web build:real
cargo build -q -p lava89-core --example engine-fixtures --example engine-bunker
export LKJSTR_SMOKE_DIST="$PWD/dist" LAVA89_PREBUILT_FIXTURES=1
node web/scripts/smoke-lifecycle.mjs discard
for pass in 1 2; do
  node web/scripts/smoke-lifecycle.mjs freeze hard offline multi fallback fallback-multi fallback-follower
done
node web/scripts/smoke-lifecycle.mjs healthy clock webkit webkit-offline long
node web/scripts/smoke-lifecycle-stall.mjs
node web/scripts/smoke-engine-trap.mjs shared fallback
