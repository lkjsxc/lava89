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
scratch=$(mktemp -d /tmp/lava89-rp-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
cargo test -p lava89-core --test engine_reposters_data_test --test engine_activity_data_test
pnpm --dir web exec vitest run tests/reposters-data.test.ts
node --test scripts/engine-contract.test.mjs
pnpm --dir web exec tsc --noEmit
pnpm engine:package
node scripts/reposters-loopback.mjs
pnpm check:repo
pnpm --dir web exec biome check . --diagnostic-level=error
