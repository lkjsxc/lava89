#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web exec vitest run tests/row-pointer.test.ts tests/event-context.test.ts
pnpm --dir web build
node web/scripts/check-row-pointer.mjs "$@"
