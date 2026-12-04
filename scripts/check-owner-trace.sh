#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web exec vitest run --maxWorkers=4 tests/owner-trace.test.ts tests/time-rail.test.ts tests/time-rail-labels.test.ts tests/time-seek.test.ts tests/time-scale.test.ts tests/dm-rail.test.ts tests/feed-place.test.ts
pnpm --dir web exec tsc --noEmit
pnpm --dir web exec biome check src/views/feed-scrub.ts src/views/time-draw.ts tests/owner-trace.test.ts
