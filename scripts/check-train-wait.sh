#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
node --test --test-name-pattern='^(automatic |one FIFO train )' scripts/ship.test.mjs
