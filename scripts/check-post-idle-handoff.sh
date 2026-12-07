#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=2 RUST_TEST_THREADS=2
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
node --test --test-reporter=dot scripts/engine-transport-*.test.mjs
pnpm --dir web build:real
cargo build -q -p lava89-core --example engine-fixtures --example engine-bunker
LKJSTR_SMOKE_DIST="$PWD/dist" LAVA89_PREBUILT_FIXTURES=1 \
  xvfb-run -a node web/scripts/smoke-post-idle-handoff.mjs
