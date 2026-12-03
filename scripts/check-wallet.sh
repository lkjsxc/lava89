#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
cargo test -p lava89-core --test native_wallet_test
cargo check -p lava89-engine-worker --target wasm32-unknown-unknown
pnpm --dir web exec tsc -p .
pnpm --dir web exec vitest run tests/wallet-client.test.ts --maxWorkers=4
export LKJSTR_WASM_BINDGEN="${LKJSTR_WASM_BINDGEN:-$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen}"
cargo build -q -p lava89-nips --example list-fixtures
sh scripts/engine-build.sh
scratch=$(mktemp -d /tmp/lava89-wallet-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
TMPDIR="$scratch" node scripts/engine-native-wallet.mjs
echo "ok wallet"
