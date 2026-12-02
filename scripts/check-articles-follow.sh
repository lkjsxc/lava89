#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
cargo test -p lava89-core --test engine_followed_articles_test --test engine_article_test
pnpm --dir web exec vitest run tests/followed-articles.test.ts
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
    export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
sh scripts/engine-build.sh
short_tmp=$(mktemp -d /tmp/lava89-af.XXXXXX)
trap 'rm -rf "$short_tmp"' EXIT
TMPDIR="$short_tmp" node scripts/engine-followed-articles.mjs
