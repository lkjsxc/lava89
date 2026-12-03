#!/bin/sh
# Chained receive gate plus native funding/send with independent disposable accounts.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
export LAVA89_CDK_MINTD="${LAVA89_CDK_MINTD:-$PWD/tmp/cdk-mintd/bin/cdk-mintd}"
sh scripts/check-wallet-receive.sh
cargo clippy -p lava89-core -p lava89-engine-worker --target wasm32-unknown-unknown -- -D warnings
scratch=$(mktemp -d /tmp/lava89-send-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
TMPDIR="$scratch" node scripts/engine-wallet-receive.mjs --send
node --test scripts/engine-contract.test.mjs
pnpm --dir web exec biome check .
pnpm -s check:repo
git diff --quiet
echo "ok wallet-send"
