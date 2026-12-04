#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
export PATH="$HOME/.cargo/bin:$PATH" CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
cargo test --locked --release -q -p lava89-nips --lib new_authors_displace_old_tables
cargo test --locked --release -q -p lava89-nips --test official_crypto bip340
cargo test --locked --release -q -p lava89-protocol --test repeated_author_verify_test -- --nocapture
