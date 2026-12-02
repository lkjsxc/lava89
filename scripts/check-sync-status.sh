#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
export PATH="$HOME/.cargo/bin:$PATH"
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
scratch=$(mktemp -d /tmp/lava89-status-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
pnpm --dir web exec vitest run tests/settings-sync.test.ts tests/settings-sync-status.test.ts tests/sync-switch.test.ts tests/sync-signers.test.ts
pnpm --dir web build:real
node web/scripts/smoke-sync.mjs --status ${LAVA89_STATUS_SHOTS:+--shots="$LAVA89_STATUS_SHOTS"}
