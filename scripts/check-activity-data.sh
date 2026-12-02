#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
cargo test -p lava89-core --test engine_activity_data_test --test engine_acts_notifications_test
if [[ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
sh scripts/engine-build.sh
export TMPDIR="$(mktemp -d /tmp/la-activity-XXXXXX)"
trap 'rm -rf "$TMPDIR"' EXIT
node scripts/engine-activity-check.mjs
