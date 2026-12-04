#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
export CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
export TMPDIR="$(mktemp -d /tmp/lava89-napplet-tabs-XXXXXX)"
trap 'rm -rf "$TMPDIR"' EXIT
pnpm --dir web build:real
node web/scripts/check-napplet-tabs.mjs
