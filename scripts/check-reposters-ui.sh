#!/bin/sh
# The release train runs this from a clean checkout with no installed dependencies.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web build
node web/scripts/check-reposters-ui.mjs "$@"
