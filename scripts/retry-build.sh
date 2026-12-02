#!/bin/sh
# Run an installer build command, retrying after transient runner failures.
# Usage: sh scripts/retry-build.sh ATTEMPTS COMMAND [ARGS...]
# Between attempts it detaches lava89 disk images left mounted by a failed
# macOS dmg bundle ("hdiutil: couldn't eject ... Resource busy") and waits, so
# a dependency mirror or disk hiccup does not cost a whole release.
set -u
attempts=$1
shift
pause=${RETRY_BUILD_PAUSE:-30}
n=1
while :; do
  "$@" && exit 0
  status=$?
  if [ "$n" -ge "$attempts" ]; then
    echo "retry-build: failed $n of $attempts attempts (exit $status)" >&2
    exit "$status"
  fi
  echo "retry-build: attempt $n of $attempts failed (exit $status); retrying in ${pause}s" >&2
  if command -v hdiutil >/dev/null 2>&1; then
    hdiutil info | awk '/\/Volumes\/lava89/ { print $1 }' | while read -r disk; do
      hdiutil detach -force "$disk" || true
    done
    rm -f target/*/release/bundle/dmg/rw.*.dmg
  fi
  sleep "$pause"
  n=$((n + 1))
done
