#!/bin/sh
# External navigation in the workspace, including the sandbox and native opener.
set -eu
cd "$(git rev-parse --show-toplevel)"
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
if [ -z "${LAVA89_CHROME:-}" ]; then
  LAVA89_CHROME=$(ls -d "$HOME"/.cache/ms-playwright/chromium-*/chrome-linux64/chrome 2>/dev/null | sort | tail -n 1)
  export LAVA89_CHROME
fi
if [ -z "$LAVA89_CHROME" ]; then
  echo 'Chromium is required. Set LAVA89_CHROME or run pnpm exec playwright-core install chromium.' >&2
  exit 1
fi
pnpm --dir web build
(cd web && node scripts/check-ext-links.mjs && pnpm exec vitest run tests/nostr-link.test.ts)
cargo test --locked --manifest-path desktop/Cargo.toml --lib
pnpm -s check:repo
echo 'ok external links'
