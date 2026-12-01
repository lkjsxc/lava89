#!/bin/bash
# Pin the train before a long verification run can replace a worktree script.
set -uo pipefail
W=$(git rev-parse --show-toplevel) || exit 2
REVISION=$(git -C "$W" rev-parse HEAD) || exit 2
SCRIPT=$(git -C "$W" show "$REVISION:scripts/ship-train.py") || exit 2
cd "$W" || exit 2
exec python3 -I -c "$SCRIPT" "$REVISION" "$@"
