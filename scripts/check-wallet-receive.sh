#!/bin/sh
# Chained setup gates plus isolated mint redemption and crash recovery.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
export LAVA89_CDK_MINTD="${LAVA89_CDK_MINTD:-$PWD/tmp/cdk-mintd/bin/cdk-mintd}"
sh scripts/check-wallet-setup.sh
cargo test -p lava89-core --lib native_wallet
cargo clippy -p lava89-engine-worker --target wasm32-unknown-unknown -- -D warnings
scratch=$(mktemp -d /tmp/lava89-receive-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
TMPDIR="$scratch" node scripts/engine-wallet-receive.mjs
node --test scripts/engine-contract.test.mjs
pnpm --dir web exec biome check .
pnpm -s check:repo
git diff --quiet
echo "ok wallet-receive"
