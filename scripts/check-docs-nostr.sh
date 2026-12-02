#!/bin/sh
# The train check for the Nostr chapter of the docs: the chapter exists in both languages with the same parts,
# the other docs tests still pass, and the types and style are clean. Frontend only; no engine build needed.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
cd web
node_modules/.bin/tsc -p .
node_modules/.bin/biome check src tests
node_modules/.bin/vitest run tests/docs-nostr.test.ts tests/site.test.ts tests/ui.test.ts tests/migration.test.ts
