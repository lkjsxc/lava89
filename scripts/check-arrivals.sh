#!/bin/sh
# New posts slide into a list at rest and wait above one in use (docs/design.md, Lists).
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web exec vitest run tests/feed-flow.test.ts
pnpm --dir web build
cd web && exec node scripts/check-arrivals-browser.mjs
