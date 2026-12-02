#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
cargo test -p lava89-core --test engine_mute_edit_test --test engine_visibility_test --test engine_private_mutes_test
cargo test -p lava89-core --lib traffic_reload_reset_and_utf8_payload_counts
cargo build -q -p lava89-nips --example list-fixtures
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
    export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
sh scripts/engine-build.sh
short_tmp=$(mktemp -d /tmp/lava89-mt.XXXXXX)
trap 'rm -rf "$short_tmp"' EXIT
LAVA89_TEST_TMPDIR="$short_tmp" node scripts/engine-mute-traffic.mjs
