#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
pnpm -s check:repo
pnpm --dir web exec biome check
pnpm --dir web exec tsc --noEmit
pnpm --dir web exec vitest run tests/napplet-reactions.test.ts tests/napplet-picks.test.ts tests/napplets-home.test.ts
cargo test -p lava89-core --lib napplet_reaction
cargo test -p lava89-core --test engine_generic_thread_test --test engine_napplet_picks_test --test engine_activity_data_test --test engine_napplet_post_test
if [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
pnpm --dir web build:real
TMPDIR="$(mktemp -d /tmp/lava-post-XXXXXX)"
export TMPDIR
trap 'rm -rf "$TMPDIR"' EXIT
node web/scripts/check-napplet-react.mjs --post
node web/scripts/check-napplet-react.mjs
