#!/bin/sh
# Native Lightning-address and LNURL-pay commitments, real Worker and mock UI.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
export LAVA89_CDK_MINTD="${LAVA89_CDK_MINTD:-$PWD/tmp/cdk-mintd/bin/cdk-mintd}"
sh scripts/check-wallet-withdraw.sh
cargo test -p lava89-core --test native_wallet_address_test
cargo test -p lava89-core --lib native_wallet::address::tests
cargo build -q -p lava89-nips --example zap-fixtures
scratch=$(mktemp -d /tmp/lava89-address-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
TMPDIR="$scratch" node scripts/engine-wallet-receive.mjs --address
(cd web && TMPDIR="$scratch" node scripts/check-wallet-tab.mjs --only=address)
pnpm -s check:repo
pnpm --dir web exec biome check .
node --test scripts/engine-contract.test.mjs
git diff --quiet
echo "ok wallet-address"
