#!/bin/sh
# Runs the Rust lint steps that hosted verify runs, which train admission does not.
set -eu
PATH="$HOME/.cargo/bin:$PATH"
export PATH
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo clippy -p lava89-engine-worker --target wasm32-unknown-unknown -- -D warnings
echo "ok clippy"
