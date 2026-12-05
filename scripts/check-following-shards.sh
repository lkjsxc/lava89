#!/bin/sh
# Run on the train or while holding lkjstr-quiet then lkjstr-browser.
set -eu
cd "$(git rev-parse --show-toplevel)"
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
export CARGO_HOME="${CARGO_HOME:-$PWD/tmp/cargo-home}"
export XDG_CACHE_HOME="${XDG_CACHE_HOME:-$PWD/tmp/cache}"
export XDG_CONFIG_HOME="${XDG_CONFIG_HOME:-$PWD/tmp/config}"
export XDG_DATA_HOME="${XDG_DATA_HOME:-$PWD/tmp/data}"
export TMPDIR="$PWD/tmp/temp"
export LKJSTR_WASM_BINDGEN="${LKJSTR_WASM_BINDGEN:-$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen}"
if [ -z "${PLAYWRIGHT_BROWSERS_PATH:-}" ] && [ -d "$HOME/.cache/ms-playwright" ]; then
  export PLAYWRIGHT_BROWSERS_PATH="$HOME/.cache/ms-playwright"
fi
mkdir -p "$TMPDIR" tmp/following-shards
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
cargo test -q -p lava89-core --features following-shards --test engine_following_shards_test
cargo test -q -p lava89-core --features following-shards --lib following_author_and_quote_demand_share_the_retained_window
cargo run -q -p lava89-core --example engine-read-scorecard -- --following > tmp/following-shards/whole.json
cargo run -q -p lava89-core --features following-shards --example engine-read-scorecard -- --following > tmp/following-shards/shards.json
node scripts/following-shards-scorecard.mjs tmp/following-shards/whole.json tmp/following-shards/shards.json
LAVA89_FOLLOWING_SHARDS=0 pnpm --dir web build:real
whole_dist=$(mktemp -d "$PWD/tmp/following-shards/whole.XXXXXX")
trap 'rm -rf "$whole_dist"' EXIT HUP INT TERM
cp -R dist/. "$whole_dist/"
LAVA89_FOLLOWING_SHARDS=1 pnpm --dir web build:real
node web/scripts/smoke-following-shards.mjs "$whole_dist" "$PWD/dist"
