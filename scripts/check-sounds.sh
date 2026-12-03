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
TMPDIR=$(mktemp -d /tmp/l89-snd-XXXXXX)
export TMPDIR
trap 'rm -rf "$TMPDIR"' EXIT
pnpm -s check:repo
pnpm --dir web exec biome check .
pnpm --dir web exec tsc --noEmit
node --test scripts/engine-contract.test.mjs
node web/scripts/check.ts --static-only
pnpm --dir web exec vitest run tests/sounds.test.ts --reporter=verbose
pnpm --dir web build:real
node web/scripts/check-sounds.mjs "$@"
