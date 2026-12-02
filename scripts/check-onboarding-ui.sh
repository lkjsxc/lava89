#!/bin/sh
# Create account and the open key backup: unit tests, types, and the mock-build review captures (loopback only).
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
scratch=$(mktemp -d /tmp/lava89-onb-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
cd web
pnpm exec tsc --noEmit
pnpm exec vitest run tests/join.test.ts tests/vault-ui-backup.test.ts tests/vault-ui-account.test.ts
node scripts/build.ts
node scripts/shots-onboarding.ts "$scratch/shots"
