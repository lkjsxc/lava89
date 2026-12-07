#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
export CARGO_BUILD_JOBS=2 RUST_TEST_THREADS=2
export PATH="$HOME/.cargo/bin:$PATH"
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web exec vitest run tests/wm-store.test.ts tests/sync-revisions.test.ts
pnpm --dir web build:real
for browser in chromium firefox; do
  for transport in shared dedicated; do
    for width in 1440 390; do
      set -- --layout-revert
      [ "$browser" = chromium ] || set -- "$@" --firefox
      [ "$transport" = shared ] || set -- "$@" --dedicated
      [ "$width" = 1440 ] || set -- "$@" --layout-phone
      node web/scripts/smoke-sync.mjs "$@"
    done
  done
done
