#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
node --test scripts/ship.test.mjs scripts/ship-admission-vitest.test.mjs
