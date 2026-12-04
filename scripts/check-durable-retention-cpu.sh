#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
pnpm --dir web build:real
node scripts/worker-retention-cpu.mjs
