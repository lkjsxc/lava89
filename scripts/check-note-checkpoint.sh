#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=2 RUST_TEST_THREADS=2
node --test scripts/engine-transport-action.test.mjs
cargo test --locked -q -p lava89-core --lib -- note_checkpoint
cargo test --locked -q -p lava89-core --lib -- reload_retries_only_the_checkpointed_signed_event
