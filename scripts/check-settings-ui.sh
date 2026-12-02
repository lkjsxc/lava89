#!/bin/sh
# Focused train check for grouped mutes, per-view reveal, Stats and relay sync.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
scratch=$(mktemp -d /tmp/lava89-settings-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
cd web
pnpm vitest run tests/settings-mutes.test.ts tests/muted-plan.test.ts tests/note-hidden.test.ts tests/settings-sync.test.ts tests/stats-home.test.ts tests/stats.test.ts tests/docs-nostr.test.ts
node scripts/build.ts
node scripts/smoke.ts --only=hidden
node scripts/shots-settings-ui.ts --out="$scratch/captures"
