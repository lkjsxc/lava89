#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
status=0
result=$(cargo test --locked -q -p lava89-core --lib engine::network::library:: -- --color never) || status=$?
printf '%s\n' "$result"
[ "$status" -eq 0 ] || exit "$status"
if ! printf '%s\n' "$result" | grep -Eq '^test result: ok\. [1-9][0-9]* passed;'; then
  echo 'Expected at least one passing lava89-core library test' >&2
  exit 1
fi
sh scripts/check-lava89lib.sh
