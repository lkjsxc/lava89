#!/bin/sh
# The train's check for the Trending tab: the engine's cache-only read (core tests), the wire contract, and the
# tab's web check and unit tests (client lifecycle, version gate, states and view).
set -eu
cd "$(git rev-parse --show-toplevel)"
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
cargo test -p lava89-core --lib -- trending wire
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
node --test scripts/engine-contract.test.mjs
pnpm --dir web check
pnpm --dir web exec vitest run --maxWorkers=4 tests/trending.test.ts tests/trending-states.test.ts \
  tests/trending-view.test.ts tests/gated.test.ts
