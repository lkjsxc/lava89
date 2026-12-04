#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
cargo test -q -p lava89-engine-worker work_counters
cargo check -q -p lava89-engine-worker --target wasm32-unknown-unknown
