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
scratch=$(mktemp -d /tmp/lava89-launch-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
pnpm --dir web exec vitest run tests/launch-tabs.test.ts tests/nostr-link.test.ts
pnpm --dir web build:real
for kind in thread notifications compose; do
  node web/scripts/smoke-sync.mjs --launch-tabs --launch-kind="$kind"
done
