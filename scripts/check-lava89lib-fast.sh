#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
cargo test --locked -q -p lava89-core --lib engine::network::library::tests
sh scripts/check-lava89lib.sh
