#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
scratch=$(mktemp -d /tmp/lava89-td-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
cd web
pnpm exec vitest run tests/tab-defaults.test.ts tests/workspace-defaults.test.ts tests/workspace-reset.test.ts tests/vault-ui-backup.test.ts
pnpm build
node scripts/shots-tab-defaults.ts
node scripts/shots-onboarding.ts "$scratch/onboarding"
