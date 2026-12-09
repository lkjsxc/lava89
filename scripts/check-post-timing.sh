#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
export PATH="$HOME/.cargo/bin:$PATH" CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
scratch=$(mktemp -d /tmp/l89-ptime-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
cargo test -q -p lava89-core --lib post_wire_timing
pnpm --dir web exec vitest run tests/compose-pending.test.ts tests/delivery-outbox.test.ts tests/post-timing-offer.test.ts
cargo build -q -p lava89-core --example engine-fixtures --example engine-bunker
pnpm --dir web build:real
LKJSTR_SMOKE_DIST="$PWD/dist" LAVA89_PREBUILT_FIXTURES=1 node web/scripts/smoke-post-timing.mjs
