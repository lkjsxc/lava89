#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
export LKJSTR_WASM_BINDGEN="${LKJSTR_WASM_BINDGEN:-$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen}"
export TMPDIR="$(mktemp -d /tmp/l89open-XXXXXX)"
trap 'rm -rf "$TMPDIR"' EXIT
cargo test -q -p lava89-core --test engine_thread_order_test --test engine_generic_thread_test --test engine_thread_review_test --test engine_read_cached_focus_test --test engine_visibility_test --test cache_context_deletion_test
pnpm --dir web build:real
node web/scripts/check-open-fast.mjs
