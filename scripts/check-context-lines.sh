#!/bin/sh
# The small lines over a note line up: repost mark, name and words, and labels (docs/design.md, A note).
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
scratch=$(mktemp -d /tmp/l89lines-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
cd web
node scripts/build.ts
node scripts/check-context-lines.mjs
node scripts/check-act-row-names.mjs
