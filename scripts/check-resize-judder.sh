#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web exec vitest run --maxWorkers=4 \
  tests/layout-sizes.test.ts tests/layout-zoom.test.ts tests/wm-store.test.ts
