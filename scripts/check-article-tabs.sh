#!/bin/sh
# The train runs this focused check in a fresh checkout (owner Post 198021): an open item's tab is no longer brought to
# the front (choosing it again opens a second tab; a mouse double-click opens it once; a tap always opens), and a press
# on an open article still opens nothing. The repo rules, the web gate, the row pointer tests, the mock browser checks,
# then the production bundle against a loopback relay (article, comments, naddr quote), at 390 and 1440 wide, with a
# mouse and with touch.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm check:repo
pnpm --dir web check
(cd web && node_modules/.bin/biome format scripts src tests)
pnpm --dir web exec vitest run tests/row-pointer.test.ts tests/open-once.test.ts tests/open-settings.test.ts tests/compose-quote.test.ts
(cd web && node scripts/build.ts)
node web/scripts/check-article-click.mjs
node web/scripts/check-row-pointer.mjs
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
pnpm --dir web build:real
node web/scripts/check-article-tabs-real.mjs
test -z "$(git status --porcelain)"
