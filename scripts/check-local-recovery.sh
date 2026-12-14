#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
cargo test --locked -q -p lava89-core --lib residency_tests
cargo test --locked -q -p lava89-core --lib engine::sync::
cargo test --locked -q -p lava89-core --test engine_note_reconciliation_test
pnpm --dir web exec vitest run --maxWorkers=4 tests/sync-commit.test.ts tests/sync-edits.test.ts tests/sync-revisions.test.ts tests/napplet-adoption.test.ts
pnpm --dir web build:real
node web/scripts/smoke-sync.mjs
node web/scripts/smoke-sync.mjs --layout-revert
node web/scripts/smoke-note-authority.mjs dist
