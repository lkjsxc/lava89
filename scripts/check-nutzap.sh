#!/bin/sh
# Note-targeted ecash, legacy Lightning fallback, and the inherited wallet gates.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
export LAVA89_CDK_MINTD="${LAVA89_CDK_MINTD:-$PWD/tmp/cdk-mintd/bin/cdk-mintd}"
sh scripts/check-wallet-pay-ui.sh
scratch=$(mktemp -d /tmp/lava89-nutzap-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
pnpm --dir web build
TMPDIR="$scratch" node web/scripts/check-nutzap.mjs
TMPDIR="$scratch" node scripts/engine-wallet-receive.mjs --nutzap
pnpm -s check:repo
pnpm --dir web exec biome check .
node --test scripts/engine-contract.test.mjs
git diff --quiet
echo "ok nutzap"
