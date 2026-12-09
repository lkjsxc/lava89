#!/bin/sh
# Hand-in check for the open menu surviving another tile's list settling (mock smoke, frame section included).
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
scratch=$(mktemp -d /tmp/lava89-menu-XXXXXX)
trap 'rm -rf -- "$scratch"' EXIT
export TMPDIR="$scratch"
pnpm --dir web check
pnpm --dir web smoke:mock
pnpm check:repo
