#!/bin/sh
# Train entry point for the recipient and private-message wire regressions.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
scratch=$(mktemp -d /tmp/l89dm-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch" LAVA89_TEST_TMPDIR="$scratch"
pnpm --dir web exec vitest run tests/dm-client.test.ts tests/dm-mock.test.ts
pnpm --dir web build
(cd web && node scripts/smoke-dm-recipient.ts)
cargo test -q -p lava89-core --test engine_dm_test --test engine_dm_network_test \
  --test engine_dm_discovery_test --test engine_dm_scheduler_test \
  --test engine_dm_verification_test --test engine_dm_signers_test
cargo build -q -p lava89-core --example engine-fixtures --example engine-bunker
sh scripts/engine-package.sh
node scripts/engine-dm-signer-harness.mjs --nip17
