#!/bin/sh
# Check scripts/retry-build.sh and its use in the native release workflow.
set -eu
cd "$(git rev-parse --show-toplevel)"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export RETRY_BUILD_PAUSE=0
flaky="$tmp/flaky.sh"
printf '%s\n' '#!/bin/sh' 'n=$(cat "$1" 2>/dev/null || echo 0)' \
  'echo $((n + 1)) > "$1"' '[ "$n" -ge 1 ]' > "$flaky"
sh scripts/retry-build.sh 2 sh "$flaky" "$tmp/count" 2>/dev/null
[ "$(cat "$tmp/count")" = 2 ] || { echo 'flaky command did not run twice'; exit 1; }
if sh scripts/retry-build.sh 3 sh -c 'echo x >> "$0"; exit 7' "$tmp/fail" 2>/dev/null; then
  echo 'a failing command passed'; exit 1
else
  [ $? = 7 ] || { echo 'retry-build lost the exit status'; exit 1; }
fi
[ "$(wc -l < "$tmp/fail")" -eq 3 ] || { echo 'failing command did not run 3 times'; exit 1; }
sh scripts/retry-build.sh 1 true
[ "$(grep -c 'scripts/retry-build.sh' .github/workflows/native-release.yml)" -eq 3 ] \
  || { echo 'native-release.yml must wrap all three tauri builds'; exit 1; }
python3 -c 'import sys, yaml; yaml.safe_load(open(sys.argv[1]))' .github/workflows/native-release.yml
echo 'ok release retry'
