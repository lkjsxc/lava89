#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
node --test scripts/engine-transport-history.test.mjs scripts/engine-transport-freeze.test.mjs
