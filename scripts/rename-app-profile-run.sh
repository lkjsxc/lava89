#!/bin/sh
set -eu
proof=$1
base=$(mktemp -d "$proof/fixture.XXXXXX")
pid=''
cleanup() {
  if [ -n "$pid" ]; then kill "$pid" 2>/dev/null || :; wait "$pid" 2>/dev/null || :; fi
}
trap cleanup EXIT
export HOME="$base/home" XDG_DATA_HOME="$base/data" XDG_CONFIG_HOME="$base/config" XDG_CACHE_HOME="$base/cache"
mkdir -p "$HOME" "$XDG_DATA_HOME" "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME"
# Keep GUI process logs private; they contain only synthetic fixture output.
run() {
  exe=$1 mode=$2 label=$3
  shift 3
  LAVA89_PROFILE_PROOF_MODE="$mode" LAVA89_PROFILE_PROOF_REPORT="$base/$label" timeout 40 "$proof/$exe" "$@" > "$base/$label.log" 2>&1
  test "$(cat "$base/$label")" = ok
}
run old seed old-seed
# A live old-ID process must block the first copy, not leave a partial target.
LAVA89_PROFILE_PROOF_HOLD=1 LAVA89_PROFILE_PROOF_MODE=read LAVA89_PROFILE_PROOF_REPORT="$base/old-block" "$proof/old" > "$base/old-block.log" 2>&1 &
pid=$!
i=0
while [ ! -f "$base/old-block" ]; do
  kill -0 "$pid" || exit 1
  i=$((i+1)); test "$i" -lt 200 || exit 1
  sleep 0.1
done
test "$(cat "$base/old-block")" = ok
if LAVA89_PROFILE_PROOF_MODE=read LAVA89_PROFILE_PROOF_REPORT="$base/blocked" timeout 15 "$proof/new" > "$base/blocked.log" 2>&1; then
  echo "old writer failed to block migration" >&2; exit 1
fi
test ! -e "$XDG_DATA_HOME/com.lkjsxc.lava89"
kill "$pid"; wait "$pid" || :
pid=''
sleep 1
test -d "$XDG_DATA_HOME/com.lkjsxc.lkjstr"
find "$XDG_DATA_HOME/com.lkjsxc.lkjstr" -type f ! -name '*-shm' -print0 | sort -z | xargs -0 sha256sum > "$base/original"
run new read migrated
test -d "$XDG_DATA_HOME/com.lkjsxc.lava89"
find "$XDG_DATA_HOME/com.lkjsxc.lkjstr" -type f ! -name '*-shm' -print0 | sort -z | xargs -0 sha256sum > "$base/after"
cmp "$base/original" "$base/after"
run next read updated
# New and old app identities may run side by side after migration.
LAVA89_PROFILE_PROOF_HOLD=1 LAVA89_PROFILE_PROOF_MODE=read LAVA89_PROFILE_PROOF_REPORT="$base/old-held" "$proof/old" > "$base/old-held.log" 2>&1 &
pid=$!
i=0
while [ ! -f "$base/old-held" ]; do
  kill -0 "$pid" || exit 1
  i=$((i+1)); test "$i" -lt 200 || exit 1
  sleep 0.1
done
test "$(cat "$base/old-held")" = ok
run new read side-by-side
kill -0 "$pid"
kill "$pid"; wait "$pid" || :
pid=''
run new link cold-link 'nostr:note1abc'
sleep 1
printf 'fixture-password\n' | "$proof/new" --backup-key-and-workspace "$base/profile.l89"
export XDG_DATA_HOME="$base/import-data" XDG_CONFIG_HOME="$base/import-config" XDG_CACHE_HOME="$base/import-cache"
mkdir -p "$XDG_DATA_HOME" "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME"
if printf 'incorrect-password\n' | "$proof/new" --restore-workspace "$base/profile.l89"; then
  echo "incorrect password accepted" >&2; exit 1
fi
test ! -e "$XDG_DATA_HOME/com.lkjsxc.lava89"
printf 'fixture-password\n' | "$proof/new" --restore-workspace "$base/profile.l89"
run new read encrypted-file-import
# Separate, genuinely empty profile.
export XDG_DATA_HOME="$base/fresh-data" XDG_CONFIG_HOME="$base/fresh-config" XDG_CACHE_HOME="$base/fresh-cache"
mkdir -p "$XDG_DATA_HOME" "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME"
run new fresh fresh
test ! -e "$XDG_DATA_HOME/com.lkjsxc.lkjstr"
printf 'ok linux native old profile copy, nonextractable key, new update, side-by-side, cold Nostr link, encrypted file import, fresh\n'
