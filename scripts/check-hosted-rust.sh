#!/bin/sh
# Runs the Rust steps hosted verify runs (format, lint, workspace tests), which train admission does not.
set -eu
PATH="$HOME/.cargo/bin:$PATH"
export PATH
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace --quiet
echo "ok hosted rust"
