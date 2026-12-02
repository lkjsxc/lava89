#!/bin/sh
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
scratch=$(mktemp -d /tmp/lava89-act-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
cargo test -p lava89-core --test engine_act_targets_test --test engine_acts_notifications_test --test engine_acts_profile_test --test engine_activity_data_test
pnpm --dir web exec vitest run tests/act-targets.test.ts tests/acts-mock.test.ts tests/acts-ui.test.ts
pnpm --dir web exec tsc --noEmit
pnpm engine:package
node scripts/act-targets-loopback.mjs
pnpm check:repo
pnpm --dir web exec biome check . --diagnostic-level=error
