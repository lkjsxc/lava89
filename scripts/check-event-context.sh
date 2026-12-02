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
scratch=$(mktemp -d /tmp/l89ctx-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
cargo test -p lava89-core --test engine_event_context_test --test engine_reply_parent_test --test engine_act_targets_test --test engine_acts_notifications_test --test engine_acts_profile_test --test engine_activity_data_test
pnpm --dir web exec vitest run tests/event-context.test.ts tests/acts-ui.test.ts tests/act-targets.test.ts
pnpm --dir web exec tsc --noEmit
pnpm --dir web build:real
node web/scripts/check-event-context.mjs
pnpm check:repo
pnpm --dir web check
pnpm --dir web exec biome check "$PWD" --diagnostic-level=error
