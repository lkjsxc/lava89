#!/bin/sh
# Chained wallet gates and real disposable CDK mint. No public mint or relay.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
if [ -z "${LAVA89_CDK_MINTD:-}" ]; then
  export LAVA89_CDK_MINTD="$PWD/tmp/cdk-mintd/bin/cdk-mintd"
fi
if [ ! -x "$LAVA89_CDK_MINTD" ]; then
  if ! command -v protoc >/dev/null 2>&1; then
    cargo info protoc-bin-vendored-linux-x86_64@3.2.0 >/dev/null
    PROTOC=$(find "${CARGO_HOME:-$HOME/.cargo}/registry/src" -path '*/protoc-bin-vendored-linux-x86_64-3.2.0/bin/protoc' | head -n 1)
    export PROTOC
    test -x "$PROTOC"
  fi
  cargo install --locked cdk-mintd --version '=0.18.1' --no-default-features --features fakewallet,sqlite \
    --root "$PWD/tmp/cdk-mintd" --target-dir "$PWD/tmp/cdk-mint-target"
fi
node --test scripts/engine-contract.test.mjs
pnpm --dir web exec biome check .
sh scripts/check-wallet-tab.sh
cargo test -p lava89-core --lib native_wallet::setup::tests
scratch=$(mktemp -d /tmp/lava89-setup-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
TMPDIR="$scratch" node scripts/engine-wallet-setup.mjs
pnpm check:repo
git diff --quiet
echo "ok wallet-setup"
