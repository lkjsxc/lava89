#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
node scripts/experience-bench.mjs --help
node scripts/experience-session.mjs --help
node --test scripts/experience-bench/*.test.mjs
