#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web build
pnpm --dir web exec vitest run tests/site.test.ts tests/package.test.ts tests/package-graph.test.ts
python3 scripts/check-discoverability.py
