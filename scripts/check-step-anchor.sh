#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export PATH="$HOME/.cargo/bin:$PATH" CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
export CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
scratch=$(mktemp -d /tmp/sa-XXXX)
export TMPDIR="$scratch"
trap 'rm -rf "$scratch"' EXIT
pnpm --dir web exec vitest run --maxWorkers=4 tests/feed-place.test.ts tests/feed-live.test.ts tests/feed-notification-scroll.test.ts tests/feed-paging.test.ts
pnpm --dir web build:real
(cd web && node scripts/check-step-anchor.mjs)
pnpm --dir web build
(cd web && node scripts/smoke.ts --only=feed-keys)
