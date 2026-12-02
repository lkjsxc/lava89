#!/bin/sh
# Focused retry and retained-frame regression against the real Worker.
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
scratch=$(mktemp -d /tmp/lava89-retry-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
pnpm --dir web exec tsc --noEmit
pnpm --dir web build:real
node web/scripts/smoke-napplet-retry.mjs
cd web
LKJSTR_SMOKE_DIST="$PWD/../dist" node scripts/smoke-napplet-workspace.mjs --retention-only
