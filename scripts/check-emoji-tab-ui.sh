#!/bin/sh
# The train runs this focused check in a fresh checkout: the repo rules and unit gate, then the Custom emoji tab's
# own tests (browse, search, direct lookup, save/remove, signed-out) on fixture engines. It builds nothing.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web check
pnpm --dir web exec vitest run tests/emoji-tab.test.ts tests/emoji-discovery.test.ts
test -z "$(git status --porcelain)"
