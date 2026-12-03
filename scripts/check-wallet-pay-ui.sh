#!/bin/sh
# Mock and real Worker payment UI journeys, plus all data gates.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
export LAVA89_CDK_MINTD="${LAVA89_CDK_MINTD:-$PWD/tmp/cdk-mintd/bin/cdk-mintd}"
sh scripts/check-wallet-send.sh
scratch=$(mktemp -d /tmp/lava89-payui-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
TMPDIR="$scratch" node scripts/engine-wallet-receive.mjs --pay-ui
pnpm -s check:repo
pnpm --dir web exec biome check .
node --test scripts/engine-contract.test.mjs
git diff --quiet
echo "ok wallet-pay-ui"
