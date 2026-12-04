#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
node --test scripts/ship-bisect-cases.mjs \
  web/scripts/smoke-check-inventory.test.mjs web/scripts/smoke-real-scenarios.test.mjs
