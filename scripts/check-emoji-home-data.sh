#!/bin/sh
# Focused catalog, account membership and Worker loopback checks; no public relays.
set -eu
cd "$(git rev-parse --show-toplevel)"
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-4}" RUST_TEST_THREADS="${RUST_TEST_THREADS:-4}"
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
cargo test -p lava89-protocol --test nip51_test
cargo test -p lava89-core --test engine_emoji_discovery_test --test engine_emoji_home_test --test engine_emoji_edit_test --test engine_emoji_management_test --test engine_emoji_authority_test
pnpm --dir web exec tsc --noEmit
pnpm --dir web exec vitest run tests/emoji-discovery.test.ts --maxWorkers=2
cargo build -p lava89-core --example engine-fixtures
LAVA89_ENGINE_HARNESS=1 sh scripts/engine-build.sh
node scripts/engine-emoji-home.mjs
