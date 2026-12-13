#!/bin/sh
# The six browser smokes that drifted from the product (2026-12-13): Napplet Home discovery and the feed overlap
# fixture on the mock, then napplet tabs, orchestration, cache upgrade and retry against the real Worker.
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
scratch=$(mktemp -d /tmp/lava89-napplet-smokes-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
pnpm --dir web exec tsc --noEmit
pnpm --dir web build
node web/scripts/check-napplet-discovery.mjs
(cd web && node scripts/smoke-feed-overlap.ts)
pnpm --dir web build:real
node web/scripts/check-napplet-tabs.mjs
node web/scripts/smoke-napplet-orchestration.mjs
node web/scripts/smoke-napplet-cache-upgrade.mjs
node web/scripts/smoke-napplet-retry.mjs
