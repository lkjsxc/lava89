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
scratch=$(mktemp -d /tmp/lava89-share-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
cargo test -q -p lava89-core --test engine_relay_share_test --test engine_read_coverage_test -- --nocapture
cargo test -q -p lava89-core --lib network::resume::tests -- --nocapture
cargo test -q -p lava89-core --lib network::frontier::tests
cargo test -q -p lava89-core --test engine_relay_fairness_test --test engine_relay_limits_test --test engine_stalled_read_test --test engine_preemption_test --test engine_read_union_test --test engine_focus_policy_test --test engine_network_review_test --test engine_quality_restart_test --test engine_network_test
pnpm --dir web build:real
cargo build -q -p lava89-core --example engine-fixtures --example engine-bunker
export LKJSTR_SMOKE_DIST="$PWD/dist" LAVA89_PREBUILT_FIXTURES=1
node web/scripts/smoke-relay-share.mjs
node web/scripts/smoke-relay-limits.mjs
node web/scripts/smoke-relay-scheduler.mjs
node web/scripts/smoke-relay-fairness.mjs
node web/scripts/smoke-relay-resume.mjs
