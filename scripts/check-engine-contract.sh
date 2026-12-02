#!/bin/sh
# Generated engine contract reads protocol.ts as written; repo rules and types stay green.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
node --test scripts/engine-contract.test.mjs
pnpm check:repo
pnpm --dir web exec tsc --noEmit
