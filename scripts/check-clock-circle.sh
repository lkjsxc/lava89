#!/bin/sh
# Existing Clock checks plus the rendered circle in a real packaged app, resized in its workspace.
# Lead signs the updated Clock manifest before this gate runs.
set -eu
cd "$(git rev-parse --show-toplevel)"
sh scripts/check-clock-dial.sh
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
if [ -z "${LAVA89_CHROME:-}" ]; then
  LAVA89_CHROME=$(ls -d "$HOME"/.cache/ms-playwright/chromium-*/chrome-linux64/chrome 2>/dev/null | sort | tail -n 1)
  export LAVA89_CHROME
fi
scratch=$(mktemp -d /tmp/lava89-clock-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
pnpm --dir web build:real
cd web
node scripts/check-clock-circle.mjs
cd ..
git diff --quiet
