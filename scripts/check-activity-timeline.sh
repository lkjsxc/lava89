#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
export PATH="$HOME/.cargo/bin:$PATH"
if [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
    export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
TMPDIR=$(mktemp -d /tmp/lat-XXXX)
export TMPDIR
trap 'rm -rf "$TMPDIR"' EXIT
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
cargo test -p lava89-core --test engine_activity_data_test --test engine_event_context_test
pnpm --dir web exec vitest run --maxWorkers=4 tests/activity-timeline.test.ts tests/reactions-ui.test.ts
pnpm --dir web build
(cd web && node scripts/activity-timeline-browser.mjs)
pnpm --dir web build:real
node web/scripts/activity-timeline-real.mjs
