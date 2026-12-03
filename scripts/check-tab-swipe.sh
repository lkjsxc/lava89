#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
scratch=$(mktemp -d /tmp/lava89-tab-swipe-XXXXXX)
trap 'rm -rf -- "$scratch"' EXIT
export TMPDIR="$scratch"
pnpm --dir web build
(cd web && node scripts/smoke-tab-swipe.mjs)
sh scripts/check-tab-grab.sh
