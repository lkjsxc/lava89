#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
cargo test --locked -p lkjstr-host --lib preview::
cargo test --locked -p lava89-core --test engine_preview_test
pnpm --dir web test tests/public-snapshot-visibility.test.ts
sh scripts/check-hosted-rust.sh
echo "ok x embed"
