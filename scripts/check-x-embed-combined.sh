#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
sh scripts/check-x-embed.sh
sh scripts/check-x-embed-ui.sh
pnpm -s check:repo
