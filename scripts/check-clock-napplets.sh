#!/bin/sh
# Gate for Post 235542 (owner, 2026-12-12): lava89 ships Clock, which now holds timers and alarms, and Lava lamp;
# Post 239228 adds the stopwatch with laps (plain browser, then laps synced in the real Worker's --timer mode).
# Signed artifacts, deep links, unit tests, Clock behaviour in a plain browser, then the real Worker: two-client
# timer sync, sections, a pre-sync Timer save carried into Clock over two launches, a Timer revision that arrives
# after a failed launch read (reload, second account, switch back), a saved Timer tab opening Clock,
# the napplet workspace and the Clock circle.
set -eu
cd "$(git rev-parse --show-toplevel)"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
if [ -z "${LAVA89_CHROME:-}" ]; then
  LAVA89_CHROME=$(ls -d "$HOME"/.cache/ms-playwright/chromium-*/chrome-linux64/chrome 2>/dev/null | sort | tail -n 1)
  export LAVA89_CHROME
fi
scratch=$(mktemp -d /tmp/lava89-clock-napplets-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
node scripts/check-napplet-artifacts.mjs
cargo test -p lava89-core --lib tab_links
pnpm check:repo
pnpm --dir web check
node web/scripts/test-timer-napplet.mjs
node web/scripts/test-clock-stopwatch.mjs
node web/scripts/test-clock-hands.mjs
node web/scripts/check-clock-legible.mjs
pnpm --dir web build:real
node web/scripts/smoke-sync.mjs --timer
node web/scripts/smoke-sync.mjs --timer-section
node web/scripts/smoke-sync.mjs --timer-local
node web/scripts/smoke-sync.mjs --timer-delayed
node web/scripts/smoke-sync.mjs --napplet-identity
node web/scripts/smoke-sync.mjs --napplet
cd web
node scripts/check-clock-circle.mjs
LKJSTR_SMOKE_DIST="$PWD/../dist" node scripts/smoke-napplet-workspace.mjs
cd ..
git diff --quiet
