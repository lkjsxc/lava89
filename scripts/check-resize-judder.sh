#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir tiles test
pnpm --dir web exec vitest run --maxWorkers=4 \
  tests/resize.test.ts tests/wm-store.test.ts
