#!/bin/sh
# Mixed note receipts, sender immediacy, independent real readers and invalid evidence.
set -eu
cd "$(git rev-parse --show-toplevel)"
sh scripts/check-nutzap.sh
scratch=$(mktemp -d /tmp/lava89-nutzap-list-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
TMPDIR="$scratch" node web/scripts/check-nutzap-list.mjs
pnpm -s check:repo
pnpm --dir web exec biome check .
node --test scripts/engine-contract.test.mjs
git diff --quiet
echo "ok nutzap-list"
