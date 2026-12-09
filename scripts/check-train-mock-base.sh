#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
node --test scripts/ship-mock-cases.mjs scripts/ship-mock-receipt-cases.mjs
pnpm check:repo
