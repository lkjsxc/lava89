#!/bin/sh
# Owner Post 211862: after the app had been open a while, a post took tens of seconds or failed. The page's own reports
# kept the Worker redrawing and read-planning at a reader's pace, and each redraw grew with the window, so a Send waited.
# The train runs this in a fresh checkout: gates, formatter, engine tests, the real-engine dead-socket check, then the
# held-open check (posts at 1, 3, 5 and 10 min).
set -eu
cd "$(git rev-parse --show-toplevel)"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm check:repo
(cd web && node_modules/.bin/biome format scripts src tests)
pnpm --dir web check
cargo test -q -p lava89-core
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
pnpm --dir web build:real
scratch=$(mktemp -d /tmp/lava89-held-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
TMPDIR="$scratch" node web/scripts/check-dead-socket-publish.mjs
TMPDIR="$scratch" node web/scripts/check-held-publish.mjs
test -z "$(git status --porcelain)"
