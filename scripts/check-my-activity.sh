#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web exec vitest run tests/my-activity.test.ts
pnpm --dir web build
cd web
node scripts/check-my-activity.ts
