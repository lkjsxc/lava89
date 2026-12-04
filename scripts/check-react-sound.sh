#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
pnpm --dir web exec vitest run tests/sounds.test.ts
pnpm --dir web build:real
scratch=$(mktemp -d /tmp/l89-react-sound-XXXXXX)
trap 'rmdir "$scratch" 2>/dev/null || true' EXIT
TMPDIR="$scratch" node web/scripts/check-react-sound.mjs
