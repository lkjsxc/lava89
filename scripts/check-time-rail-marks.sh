#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm --dir web install --frozen-lockfile
pnpm --dir web exec vitest run --maxWorkers=4 tests/time-marks.test.ts tests/time-rail-labels.test.ts tests/time-rail.test.ts tests/time-rail-tail.test.ts
