#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
node --test scripts/ship.test.mjs
pnpm check:repo
pnpm --dir web check
