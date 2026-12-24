#!/bin/sh
# Nested quote cards stay inside each other and no post is said twice (owner Post 370888).
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
scratch=$(mktemp -d /tmp/l89nest-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
cd web
pnpm exec vitest run tests/reading-order.test.ts tests/note-quote.test.ts tests/event-context.test.ts
node scripts/build.ts
node scripts/check-nested-quotes.mjs
node scripts/check-note-refs.mjs
