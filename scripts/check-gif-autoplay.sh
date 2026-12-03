#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web build
TMPDIR=$(mktemp -d /tmp/gif-XXXX)
export TMPDIR
trap 'rm -rf "$TMPDIR"' EXIT
(cd web && node scripts/check-gif-autoplay-browser.mjs)
