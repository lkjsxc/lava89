#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
node scripts/check-rename-worker.mjs
node --test scripts/engine-transport-*.test.mjs
