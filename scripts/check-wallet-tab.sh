#!/bin/sh
# The native Wallet tab (lead brief, 2026-12-03): Vitest for every state and signer, then the mock-engine build in a
# browser at 390 and 1440 px, light and dark, then the data slice's own check. The release train runs this from a clean
# checkout with no installed dependencies.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
if [ -z "${LAVA89_CHROME:-}" ]; then
  LAVA89_CHROME=$(ls -d "$HOME"/.cache/ms-playwright/chromium-*/chrome-linux64/chrome 2>/dev/null | sort | tail -n 1)
  export LAVA89_CHROME
fi
scratch=$(mktemp -d /tmp/lava89-wallettab-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
(
  cd web
  node scripts/build.ts
  node scripts/check-wallet-tab.mjs
  node_modules/.bin/vitest run tests/wallet-tab.test.ts tests/wallet-client.test.ts tests/ui.test.ts tests/gated.test.ts --maxWorkers=4
  node_modules/.bin/tsc -p .
  node_modules/.bin/biome check . --diagnostic-level=error
)
pnpm check:repo
git diff --quiet
sh scripts/check-wallet.sh
echo "ok wallet-tab"
