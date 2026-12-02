#!/bin/sh
# Focused reference scheduling, publication controls and real loopback DOM check.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
export CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
scratch=$(mktemp -d /tmp/lava89-perf-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
pnpm --dir web check
pnpm check:repo
cargo test -q -p lava89-core --lib engine::network::policy::
cargo test -q -p lava89-core --lib engine::network::publish_slots::
cargo test -q -p lava89-core --lib engine::network::note_outbox::
cargo test -q -p lava89-core --test engine_acts_hydration_test --test engine_hydration_context_test --test engine_hydration_slot_stability_test --test engine_publish_slots_test --test engine_post_echo_test --test engine_account_storage_test
pnpm --dir web exec vitest run tests/note-quote.test.ts tests/public-snapshot-references.test.ts tests/delivery-compose.test.ts tests/delivery-outbox.test.ts tests/compose-pending.test.ts tests/note-redraw.test.ts
cargo build -q -p lava89-core --example engine-fixtures
pnpm --dir web build:real
if [ -z "${LAVA89_CHROME:-}" ] && [ -x "$HOME/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome" ]; then
  export LAVA89_CHROME="$HOME/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome"
fi
LAVA89_PREBUILT_FIXTURES=1 node scripts/perf-reference-loopback.mjs
