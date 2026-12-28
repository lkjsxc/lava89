#!/bin/sh
# Notices stay in the tile they came from, clear of the composer, and a failure says why (docs/interface-action-window.md).
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web build
(cd web && node scripts/check-notice-place.mjs)
exec sh scripts/check-cancel-window.sh
