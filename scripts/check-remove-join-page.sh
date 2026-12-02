#!/bin/sh
# The Create account page is gone: unit tests, types, and the mock-build browser check (loopback only) at 390 and
# 1440 px in en and ja (scripts/shots-onboarding.ts).
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
scratch=$(mktemp -d /tmp/lava89-rjp-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
cd web
pnpm exec tsc --noEmit
pnpm exec vitest run tests/workspace-defaults.test.ts tests/vault-ui-backup.test.ts tests/vault-ui-account.test.ts
node scripts/build.ts
node scripts/shots-onboarding.ts "$scratch/shots"
