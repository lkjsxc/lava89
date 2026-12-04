#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
pnpm install --frozen-lockfile
cargo test -p lava89-core --test engine_client_tag_test --quiet
node --test scripts/nostr/listen.test.mjs
