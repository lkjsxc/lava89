#!/bin/sh
# The train runs this in a fresh checkout with no installed dependencies.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web build
node web/scripts/check-common-more.mjs "$@"
