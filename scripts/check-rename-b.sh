#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web exec vitest run tests/renamed-key.test.ts tests/public-media.test.ts tests/public-snapshot-moment.test.ts tests/napplet-rename-intent.test.ts
node web/scripts/check-rename-two-tabs.mjs
echo "ok rename B independent optional records"
