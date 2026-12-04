#!/bin/sh
# Public capture must not serialize both windows for each live input burst.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web exec vitest run tests/public-snapshot-cpu.test.ts tests/public-snapshot-visibility.test.ts tests/public-snapshot-reconcile.test.ts tests/public-snapshots.test.ts
echo "ok cpu idle"
