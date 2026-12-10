#!/bin/sh
# A reaction or repost taken back while it is still being sent (2026-12-10): the press shows at once and the deletion
# follows the relay's answer, where it used to be dropped. Focused unit tests, the act-row browser checks, the
# formatter and the repository gate.
set -eu
cd "$(git rev-parse --show-toplevel)"
scratch=$(mktemp -d /tmp/l89-quick-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web exec vitest run tests/undo.test.ts tests/act-controls.test.ts tests/post-row-ui.test.ts \
  tests/acts-ui.test.ts tests/reactions-ui.test.ts tests/engine-counts.test.ts
pnpm --dir web build
(cd web && node scripts/check-post-row-ui.mjs --out="$scratch/rows" && node scripts/check-act-on-acts.mjs --out="$scratch/acts")
(cd web && node_modules/.bin/biome format scripts src tests)
pnpm check:repo
