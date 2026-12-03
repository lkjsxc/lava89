#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
cargo test -p lava89-core --test engine_activity_data_test
pnpm --dir web exec vitest run --maxWorkers=4 tests/time-seek.test.ts tests/time-rail.test.ts tests/feed-place.test.ts tests/activity-timeline.test.ts
pnpm --dir web build
(cd web && node scripts/rail-end-browser.mjs)
