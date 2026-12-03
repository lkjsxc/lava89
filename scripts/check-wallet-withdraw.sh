#!/bin/sh
# Chained native payment UI checks and real FakeWallet melt/recovery.
set -eu
cd "$(git rev-parse --show-toplevel)"
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
export LAVA89_CDK_MINTD="${LAVA89_CDK_MINTD:-$PWD/tmp/cdk-mintd/bin/cdk-mintd}"
sh scripts/check-wallet-pay-ui.sh
cargo test -p lava89-core --lib native_wallet::melt::tests
scratch=$(mktemp -d /tmp/lava89-withdraw-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
TMPDIR="$scratch" node scripts/engine-wallet-receive.mjs --withdraw
pnpm -s check:repo
pnpm --dir web exec biome check .
node --test scripts/engine-contract.test.mjs
git diff --quiet
echo "ok wallet-withdraw"
