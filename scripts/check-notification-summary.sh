#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
scratch=$(mktemp -d /tmp/l89ns-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
cargo test -p lava89-core --lib engine::wire::notifications::tests
cargo test -p lava89-core --test engine_notification_summary_test --test engine_acts_notifications_test --test engine_notification_wishes_test --test engine_zap_read_test --test engine_zap_runtime_test --test engine_private_lists_local_policy_test --test engine_acts_bounds_test --test engine_event_context_test -- --nocapture
pnpm --dir web exec vitest run tests/account-availability.test.ts
sh scripts/engine-build.sh
node web/scripts/check-notification-summary.mjs
pnpm check:repo
pnpm --dir web check
pnpm --dir web exec biome check "$PWD" --diagnostic-level=error
