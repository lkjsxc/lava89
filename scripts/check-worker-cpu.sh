#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
cargo test -q -p lava89-core --lib network::information_cache::tests
cargo test -q -p lava89-core --test engine_worker_cpu_test --test engine_network_test --test engine_quality_restart_test --test engine_stalled_read_test
echo "ok worker cpu"
