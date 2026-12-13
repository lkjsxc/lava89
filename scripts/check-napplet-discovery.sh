#!/bin/sh
# The train runs this from a clean checkout with no installed dependencies: the Napplet Home unit tests, then the built
# mock at 390 and 1440 (ordering by reactors, each napplet once, states, launch, person and tag filters, a pasted link in New tab).
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web exec vitest run tests/napplets-home.test.ts
pnpm --dir web build
node web/scripts/check-napplet-discovery.mjs
test -z "$(git status --porcelain)"
