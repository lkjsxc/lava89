#!/bin/sh
# The train runs focused checks before building its candidate. The public documentation: no placeholder copy,
# changelog newest entry is the newest release tag or one behind, English and Japanese page sets match, and the Nostr
# chapter (shared by the app's Docs tab and the public Nostr page) passes its test.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
before=$(git status --porcelain)
scratch=$(mktemp -d /tmp/lava89-docs-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
cd web
node scripts/site.ts "$scratch"
node scripts/check-docs-refresh.mjs "$scratch"
pnpm exec vitest run tests/docs-nostr.test.ts tests/site.test.ts
cd ..
test "$before" = "$(git status --porcelain)" || { git status --short; echo "docs check left the checkout dirty" >&2; exit 1; }
