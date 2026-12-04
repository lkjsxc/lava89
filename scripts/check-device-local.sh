#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
export PATH="$HOME/.cargo/bin:$PATH"
if [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
pnpm --dir web exec vitest run tests/device-local.test.ts tests/napplet-identity-sync.test.ts tests/sync-revisions.test.ts tests/tab-defaults.test.ts tests/tab-dup.test.ts
pnpm --dir web build:real
node web/scripts/smoke-device-local.mjs
node web/scripts/smoke-device-local.mjs --hidden
for mode in visible hidden hidden-read; do
  node web/scripts/smoke-sync.mjs --idle-peer="$mode"
done
node web/scripts/smoke-sync.mjs
