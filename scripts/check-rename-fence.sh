#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
# The real graph, never a mock engine, with distinct asset paths and an isolated browser.
sh scripts/engine-package.sh
node scripts/check-rename-fence.mjs
