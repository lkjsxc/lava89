#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
scratch=$(mktemp -d /tmp/lava89-fast-split-XXXXXX)
trap 'rm -rf -- "$scratch"' EXIT
export TMPDIR="$scratch"
pnpm --dir web build
(cd web && node scripts/smoke-fast-split.mjs)
sh scripts/check-tab-swipe.sh
sh scripts/check-tab-order.sh
