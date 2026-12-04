#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
cargo test -p lava89-core --test engine_hidden_history_test --test engine_even_history_test --test engine_timeline_test
pnpm --dir web install --frozen-lockfile
pnpm --dir web exec vitest run --maxWorkers=4 tests/public-snapshots.test.ts tests/public-snapshot-moment.test.ts tests/feed-live.test.ts tests/time-seek.test.ts tests/time-rail.test.ts
