#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
pnpm -s check:repo
pnpm --dir web exec biome check .
pnpm --dir web exec tsc --noEmit
node --test scripts/engine-contract.test.mjs
node web/scripts/check.ts --static-only
pnpm --dir web exec vitest run tests/sounds.test.ts
pnpm --dir web build:real
node web/scripts/check-sounds.mjs
