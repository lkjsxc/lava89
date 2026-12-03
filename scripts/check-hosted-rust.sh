#!/bin/sh
# Runs Rust formatting, native Clippy and workspace tests from hosted verify.
set -eu
PATH="$HOME/.cargo/bin:$PATH"
export PATH
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace --quiet
echo "ok hosted rust"
