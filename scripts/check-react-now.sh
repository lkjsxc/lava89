#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
if [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
pnpm --dir web build:real
scratch=$(mktemp -d /tmp/lava89-reactions-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
TMPDIR="$scratch" node web/scripts/check-react-now.mjs
TMPDIR="$scratch" node web/scripts/check-napplet-react.mjs --post
TMPDIR="$scratch" node web/scripts/check-napplet-react.mjs
