#!/bin/bash
# Loaded in full from the pinned Git revision by ship.sh before any gate runs.
set -uo pipefail
export LKJSTR_WASM_BINDGEN=${LKJSTR_WASM_BINDGEN:-$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen}
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4 CARGO_INCREMENTAL=0
export CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_TEST_DEBUG=0 GIT_TERMINAL_PROMPT=0
export PATH="$PATH:$HOME/.cargo/bin"
# Build XDG directories must not hide the existing GitHub login.
# An explicit GH_CONFIG_DIR or a login in the chosen XDG directory wins.
if [[ -z "${GH_CONFIG_DIR:-}" && ! -f "${XDG_CONFIG_HOME:-$HOME/.config}/gh/hosts.yml" && -f "$HOME/.config/gh/hosts.yml" ]]; then
  export GH_CONFIG_DIR="$HOME/.config/gh"
fi
NOTE=${1:?owner note}
MODE=${2-}
W=${3:?worktree}
REVISION=${4:?tested revision}
OUTPUT=${5:-}
CONTROL=${6:-$REVISION}
BASE=${7:-}
STAGED=0
R=/root/forgejo-restore-20260906T232532/repos/bootstrap-infra
STATE=${LKJSTR_SHIP_STATE_DIR:-$HOME/.local/state}
mkdir -p "$W/tmp" "$STATE" || exit 2
if [[ -z "$OUTPUT" ]]; then
  # Direct invocation is used by the driver regression fixtures.
  exec 9>"$STATE/lkjstr-ship.lock"
  flock -w 7200 9 || exit 1
  OUTPUT="$W/tmp"
else
  STAGED=1
  exec 3>&1
fi
# Acquire the shared lock before replacing another attempt's result/log.
: > "$OUTPUT/ship.out"
exec >"$OUTPUT/ship.log" 2>&1
end() { printf '%s\n' "$1" >> "$OUTPUT/ship.out"; exit "$2"; }
fail() { end "NOT SHIPPED: $1" 1; }
clean() { local STATUS; STATUS=$(git status --porcelain) && [[ -z "$STATUS" ]]; }
candidate_failed() {
  cd "$W" || fail 'no worktree after gate'
  [[ "$(git rev-parse HEAD)" = "$REVISION" ]] && clean || fail 'source changed during verification'
  if (( STAGED )); then
    printf 'FAILED %s\n' "$1" >&3 || fail 'release train disconnected'
  fi
  fail "$1"
}
NOTIFY=${LKJSTR_SHIP_NOTIFY:-1}
[[ "$NOTIFY" == 0 || "$NOTIFY" == 1 ]] || fail 'LKJSTR_SHIP_NOTIFY must be 0 or 1'
cd "$W" || fail 'no worktree'
[[ "$(git rev-parse HEAD)" = "$REVISION" ]] && clean || fail 'uncommitted changes or unreadable worktree'
git fetch -q origin main || fail 'cannot fetch main'
git merge-base --is-ancestor origin/main "$REVISION" || fail 'origin/main is not in HEAD: rebase first'
C=$(git rev-parse --short "$REVISION") || fail 'no short revision'
# Authenticate before the costly gates; both pushes name the pinned tested revision.
git push --dry-run -q origin "$REVISION:refs/heads/main" ||
  fail 'cannot authenticate the tested-source push; live is unchanged'
RUN=$(mktemp -d "$OUTPUT/ship-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX") || fail 'cannot retain ship evidence'
RECEIPT_CODE=$(git show "$REVISION:scripts/ship-receipt.mjs") || fail 'cannot snapshot receipt validator'
ENQUEUE_CODE=$(git show "$REVISION:scripts/nostr-enqueue.mjs") || fail 'cannot snapshot Nostr enqueue'
CLEANUP_CODE=$(git show "$REVISION:scripts/ship-clean.mjs") || fail 'cannot snapshot cleanup policy'
SMOKE_CODE=$(git show "$REVISION:scripts/ship-smoke.py") || fail 'cannot snapshot smoke supervisor'
ARCHIVE_CODE=$(git show "$REVISION:scripts/ship-archive.py") || fail 'cannot snapshot archive validator'
# Retain the exact argument bytes supplied to each interpreter.
printf '%s' "$BASH_EXECUTION_STRING" > "$RUN/ship-run.sh" &&
  printf '%s' "$RECEIPT_CODE" > "$RUN/ship-receipt.mjs" &&
  printf '%s' "$ENQUEUE_CODE" > "$RUN/nostr-enqueue.mjs" &&
  printf '%s' "$CLEANUP_CODE" > "$RUN/ship-clean.mjs" &&
  printf '%s' "$SMOKE_CODE" > "$RUN/ship-smoke.py" &&
  printf '%s' "$ARCHIVE_CODE" > "$RUN/ship-archive.py" &&
  git show "$CONTROL:scripts/ship.sh" > "$RUN/ship.sh" &&
  printf '%s\n' "$REVISION" > "$RUN/revision" || fail 'cannot retain executed scripts'
SCRIPTS=("$RUN/ship.sh" "$RUN/ship-run.sh" "$RUN/ship-receipt.mjs" "$RUN/ship-clean.mjs" "$RUN/ship-smoke.py"
  "$RUN/ship-archive.py" "$RUN/nostr-enqueue.mjs")
if (( STAGED )); then
  for SCRIPT in ship-train.py ship-queue.py ship-admission.py ship-bisect.py ship-smoke-retry.py ship-mock-compare.py; do
    git show "$CONTROL:scripts/$SCRIPT" > "$RUN/$SCRIPT" || fail 'cannot retain train scripts'
    SCRIPTS+=("$RUN/$SCRIPT")
  done
else
  git show "$CONTROL:scripts/ship-mock-compare.py" > "$RUN/ship-mock-compare.py" || fail 'cannot retain mock comparison helper'
  SCRIPTS+=("$RUN/ship-mock-compare.py")
fi
sha256sum "${SCRIPTS[@]}" > "$RUN/scripts.sha256" || fail 'cannot bind executed scripts'
chmod a-w "${SCRIPTS[@]}" || fail 'cannot protect retained scripts'
# Copied package fixtures resolve TypeScript from the repository root.
timeout 300 pnpm install --frozen-lockfile || fail 'pnpm install --frozen-lockfile (root)'
cd "$W/web" || fail 'no web/'
if (( STAGED )); then
  timeout 300 pnpm install --frozen-lockfile || fail 'pnpm install --frozen-lockfile (web)'
fi
LKJSTR_SMOKE_OUTPUT="$RUN" timeout 1800 pnpm check || candidate_failed 'pnpm check'
MOCK="$RUN/mock-smoke"
mock_attempt() {
  local DEST=$1 COMMAND=$2 STATUS
  mkdir -p "$DEST" || fail 'cannot create mock smoke evidence directory'
  STATUS=$(LKJSTR_SMOKE_OUTPUT="$DEST" LKJSTR_MOCK_STEPS="${3-}" LKJSTR_MOCK_DIST="${4-}" \
    python3 -I -c "$SMOKE_CODE" "$DEST" 1800 60 pnpm "$COMMAND") || fail 'cannot settle mock smoke processes'
  printf '%s\n' "$STATUS" > "$DEST/status" || fail 'cannot retain mock smoke status'
  cat "$DEST/stdout" && cat "$DEST/stderr" >&2 || fail 'cannot read mock smoke logs'
  [[ "$STATUS" == 0 || "$STATUS" == 1 ]] || fail "mock smoke stopped before a verdict (exit $STATUS)"
}
MOCK_CHECK="$RUN/ship-mock-compare.py"
mock_attempt "$MOCK" smoke:mock
RED=$(python3 -I "$MOCK_CHECK" "$MOCK") || fail 'mock smoke stopped without a verdict'
if [[ -n "$RED" ]]; then
  (( STAGED )) || candidate_failed "pnpm smoke:mock: $RED"
  # Keep the candidate's mock build for one rerun of steps that the base passes.
  mv "$W/dist" "$MOCK/dist" || fail 'cannot retain the candidate mock build'
  [[ "$BASE" =~ ^[a-f0-9]{40}$ && "$BASE" != "$REVISION" ]] &&
    git merge-base --is-ancestor "$BASE" "$REVISION" || fail 'missing exact shipping base'
  BASE_MOCK="$RUN/mock-base"
  mkdir "$BASE_MOCK" || fail 'cannot retain base evidence'
  printf '%s\n' "$BASE" > "$BASE_MOCK/revision" || fail 'cannot retain base revision'
  printf 'Comparing failed mock steps on %s: %s\n' "$BASE" "$RED"
  # Build exact base bytes, then restore the candidate checkout. Run the same
  # candidate harness against the retained base mock build, with only red steps.
  # Thus even a newly added test can be compared on a base without replay support.
  cd "$W" || fail 'no worktree for base comparison'
  [[ "$(git rev-parse HEAD)" = "$REVISION" ]] && clean || fail 'source changed during mock smoke'
  git checkout --detach -q "$BASE" || fail 'cannot check out shipping base'
  (
    timeout 300 pnpm install --frozen-lockfile &&
    cd "$W/web" &&
    timeout 300 pnpm install --frozen-lockfile &&
    timeout 300 pnpm build &&
    [[ "$(git rev-parse HEAD)" = "$BASE" ]] && clean &&
    mv "$W/dist" "$BASE_MOCK/dist"
  ) > "$BASE_MOCK/build.log" 2>&1
  BASE_BUILD_STATUS=$?
  cd "$W" && git checkout --detach -q "$REVISION" && clean ||
    fail 'cannot restore tested candidate after base comparison'
  [[ "$BASE_BUILD_STATUS" == 0 ]] || fail "cannot build shipping base; see $BASE_MOCK/build.log"
  timeout 300 pnpm install --frozen-lockfile || fail 'cannot restore candidate dependencies (root)'
  cd "$W/web" && timeout 300 pnpm install --frozen-lockfile ||
    fail 'cannot restore candidate dependencies (web)'
  python3 -I -c "$ARCHIVE_CODE" inventory "$BASE_MOCK/dist" > "$BASE_MOCK/manifest.json" ||
    fail 'cannot bind the base mock build'
  mock_attempt "$BASE_MOCK" smoke:mock:steps "$MOCK/smoke-mock-report.json" "$BASE_MOCK/dist"
  python3 -I -c "$ARCHIVE_CODE" inventory "$BASE_MOCK/dist" | cmp -s - "$BASE_MOCK/manifest.json" ||
    fail 'base mock build changed during replay'
  [[ "$(git rev-parse HEAD)" = "$REVISION" ]] && clean || fail 'source changed during base replay'
  RED=$(python3 -I "$MOCK_CHECK" "$MOCK" "$BASE_MOCK" "$REVISION" "$BASE" "$OUTPUT/mock-base-verdict.json") ||
    fail 'mock smoke base comparison is incomplete'
  if [[ -n "$RED" ]]; then
    # The base compare takes one sample. Rerun the head's regressed steps once
    # on its own build; a clean pass is recorded as a flake and admitted.
    RERUN="$RUN/mock-rerun"
    STEPS=$(python3 -I "$MOCK_CHECK" --rerun-plan "$MOCK" "$OUTPUT/mock-base-verdict.json" "$RUN/mock-rerun-plan.json") ||
      fail 'cannot plan the mock smoke rerun'
    printf 'Rerunning failed mock steps the base passed, once: %s\n' "$STEPS"
    mock_attempt "$RERUN" smoke:mock:steps "$RUN/mock-rerun-plan.json" "$MOCK/dist"
    [[ "$(git rev-parse HEAD)" = "$REVISION" ]] && clean || fail 'source changed during mock rerun'
    FIRST_RED=$RED
    RED=$(python3 -I "$MOCK_CHECK" --settle "$RERUN" "$OUTPUT/mock-base-verdict.json") ||
      fail 'mock smoke rerun is incomplete'
    [[ -n "$RED" ]] || printf 'Admitted mock flake after one passing rerun: %s\n' "$FIRST_RED"
  fi
  [[ -z "$RED" ]] || candidate_failed "pnpm smoke:mock: $RED"
fi
# Build and package once: the smoke serves files extracted from this archive, and the host receives its bytes.
LKJSTR_SMOKE_OUTPUT="$RUN" timeout 1200 pnpm build:real || candidate_failed 'pnpm build:real'
pnpm package || candidate_failed 'pnpm package'
cd "$W" || fail 'no worktree after build'
T="$RUN/lkjstr-dist.tar.gz"
cp "$W/tmp/lkjstr-dist.tar.gz" "$T" && chmod a-w "$T" || fail 'cannot retain the exact archive'
[[ "$(git rev-parse HEAD)" = "$REVISION" ]] && clean || fail 'source changed during verification'
D="$RUN/served"
M="$RUN/served-manifest.json"
digest() { sha256sum < "$1" | cut -d' ' -f1; }
verify_served() {
  [[ "$1" = "$SERVED" && "$(digest "$M")" = "$MANIFEST_HASH" ]] &&
    python3 -I -c "$ARCHIVE_CODE" inventory "$D" | cmp -s - "$M" ||
    fail 'smoked files differ from the shipped archive'
}
# The pre-smoke digest reads stdin; the final archive hash below stays after the last source check.
SERVED=$(digest "$T") && printf '%s  lkjstr-dist.tar.gz\n' "$SERVED" > "$RUN/archive.sha256" ||
  fail 'cannot bind the exact archive'
python3 -I -c "$ARCHIVE_CODE" extract "$T" "$D" > "$M" && chmod a-w "$M" &&
  MANIFEST_HASH=$(digest "$M") ||
  fail 'cannot extract the exact archive'
verify_served "$(digest "$T")"
cd "$W/web" || fail 'no web/'
smoke_attempt() {
  local ATTEMPT="$RUN/smoke-$1" CODE
  mkdir "$ATTEMPT" || fail 'cannot create smoke evidence directory'
  printf 'Smoke attempt %s evidence: %s\n' "$1" "$ATTEMPT"
  CODE=$(LKJSTR_SHOTS=1 LKJSTR_SMOKE_OUTPUT="$ATTEMPT" LKJSTR_SMOKE_DIST="$D" LKJSTR_SMOKE_RETRY="${2-}" \
    python3 -I -c "$SMOKE_CODE" "$ATTEMPT" 2400 60 pnpm smoke:served) || fail 'cannot settle owned smoke processes'
  (cd "$ATTEMPT" && find . -type f ! -path './evidence.sha256' -print0 | sort -z | xargs -0 sha256sum -- > evidence.sha256) ||
    fail 'cannot bind smoke evidence'
  printf '%s\n' "$CODE" > "$ATTEMPT/status.tmp" && mv "$ATTEMPT/status.tmp" "$ATTEMPT/status" ||
    fail 'cannot retain smoke status'
  cat "$ATTEMPT/stdout" && cat "$ATTEMPT/stderr" >&2 || fail 'cannot read smoke logs'
  verify_served "$(digest "$T")"
  return "$CODE"
}
if (( STAGED )); then
  STATUS=0
  smoke_attempt 1 || STATUS=$?
  if (( STATUS )); then
    [[ "$STATUS" == 1 ]] || fail "smoke stopped before a scenario verdict (exit $STATUS)"
    FIRST_SCENARIOS="$RUN/smoke-1/smoke-real-scenarios.json"
    RETRY_CHECK="$RUN/ship-smoke-retry.py"
    FAILED=$(python3 -I "$RETRY_CHECK" "$FIRST_SCENARIOS") || fail 'smoke stopped without a complete scenario verdict'
    printf 'Retrying failed smoke scenarios: %s\n' "$FAILED"
    STATUS=0
    smoke_attempt 2 "$FIRST_SCENARIOS" || STATUS=$?
    RED=$(python3 -I "$RETRY_CHECK" "$FIRST_SCENARIOS" "$RUN/smoke-2/smoke-real-scenarios.json") ||
      fail 'smoke retry stopped without a complete scenario verdict'
    if [[ "$STATUS" == 1 && -n "$RED" ]]; then
      candidate_failed "pnpm smoke:served: $RED failed twice"
    fi
    [[ "$STATUS" == 0 && -z "$RED" ]] || fail 'smoke retry status disagrees with its scenario verdict'
    printf '%s\n' "$FAILED" > "$RUN/recovered-smoke" || fail 'cannot retain smoke retry result'
  fi
  printf 'READY %s\n' "$RUN" >&3 || fail 'release train disconnected'
  read -r ACTION && [[ "$ACTION" = publish ]] || end 'Checked candidate retained without deployment.' 0
else
  smoke_attempt 1 || smoke_attempt 2 || fail 'pnpm smoke:served (twice)'
fi
cd "$W" || fail 'no worktree after smoke'
[[ "$(git rev-parse HEAD)" = "$REVISION" ]] && clean || fail 'source changed during verification'
H=$(sha256sum "$T" | cut -d' ' -f1) || fail 'no package digest'
I=$(tar xzOf "$T" ./index.html | sha256sum | cut -d' ' -f1) || fail 'no packaged index'
[[ "$H" =~ ^[a-f0-9]{64}$ && "$I" =~ ^[a-f0-9]{64}$ ]] || fail 'invalid package digest'
verify_served "$H"
# Authentication or a concurrent main update must fail before any live change.
touch "$RUN/publication-started" || fail 'cannot record publication attempt'
git push -q origin "$REVISION:refs/heads/main" || fail 'cannot push the tested commit; live is unchanged'
git fetch -q origin main || fail 'cannot confirm main; live is unchanged'
[[ "$(git rev-parse origin/main)" = "$REVISION" ]] || fail 'main changed after verification; live is unchanged'
REMOTE="/root/lkjstr-inbox/lkjstr-dist-$C-$H.tar.gz"
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=20 root@archserver)
"${SSH[@]}" 'mkdir -p /root/lkjstr-inbox' &&
  "${SSH[@]}" "cat > $REMOTE && sha256sum $REMOTE" < "$T" | grep -q "^$H " || fail 'cannot send the exact package'
# Only exit 75 means the host refused before activation because its lock is busy.
# Transport failure and other errors are not safe reasons to repeat a deployment.
host() {
  local ACTION=$1 OUTPUT=$2 ATTEMPT=0 CODE
  while :; do
    "${SSH[@]}" "cd $R && python3 -B ops/lkjstr.py $ACTION" > "$OUTPUT"
    CODE=$?
    (( CODE == 0 )) && return 0
    (( CODE == 75 )) || return "$CODE"
    ATTEMPT=$((ATTEMPT + 1))
    (( ATTEMPT < 40 )) || return 75
    sleep 60
  done
}
deploy() {
  local SLOT=$1 BEFORE=${2:-}
  host "deploy $REMOTE $H" "$RUN/deploy-$SLOT.json" || return 1
  node --input-type=module --eval "$RECEIPT_CODE" ship-receipt deploy "$RUN/deploy-$SLOT.json" "$H" "$I" "$BEFORE" || return 1
}
verify() {
  local SLOT=$1
  host verify "$RUN/verify-$SLOT.json" || return 1
  node --input-type=module --eval "$RECEIPT_CODE" ship-receipt verify "$RUN/verify-$SLOT.json" "$H" "$I"
}
FIRST=$(deploy first) || fail 'host deployment did not finish; inspect its receipt and current release'
verify first || fail 'live verification failed; inspect the receipt and current release'
CURRENT=$FIRST
if [[ "$MODE" = --establish-rollback-baseline ]]; then
  CURRENT=$(deploy baseline "$FIRST") || fail 'the first safe release is verified; compatible rollback baseline is incomplete'
  verify baseline || fail 'the first safe release is verified; compatible rollback baseline verification is incomplete'
fi
VERIFIED_AT=$(date +%s) || end "SHIPPED $C sha256=$H current=$CURRENT; cannot timestamp receipt" 1
QUEUE_ERROR=
if ! printf 'revision=%s\narchive=%s\nindex=%s\ncurrent=%s\nfirst=%s\nmode=%s\nverified_at=%s\n' \
    "$REVISION" "$H" "$I" "$CURRENT" "$FIRST" "$MODE" "$VERIFIED_AT" > "$RUN/summary.tmp" ||
    ! mv "$RUN/summary.tmp" "$RUN/summary"; then
  QUEUE_ERROR="; ship evidence summary write failed ($RUN)"
elif ! node --input-type=module --eval "$ENQUEUE_CODE" ship-nostr-enqueue "$STATE/lkjstr-nostr" "$RUN"; then
  # Worktrees are removed after a ship; keep the small receipts needed for recovery outside them.
  KEEP="$STATE/lkjstr-ship-evidence/${RUN##*/}"
  if mkdir -p -m 700 "$KEEP" && cp -p "$RUN/revision" "$RUN/summary" "$RUN/scripts.sha256" \
      "$RUN/nostr-enqueue.mjs" "$RUN"/deploy-*.json "$RUN"/verify-*.json "$KEEP/"; then
    QUEUE_ERROR="; Nostr enqueue failed (recover from $KEEP)"
  else
    QUEUE_ERROR="; Nostr enqueue failed (recover from $RUN)"
  fi
fi
LAST="$STATE/lkjstr-last-ship"
printf '%s %s\n' "$VERIFIED_AT" "$REVISION" > "$LAST.$$" && mv "$LAST.$$" "$LAST" ||
  end "SHIPPED $C sha256=$H current=$CURRENT; last-ship record failed$QUEUE_ERROR" 1
node --input-type=module --eval "$CLEANUP_CODE" ship-clean "$W" ||
  printf '%s\n' 'Debug cleanup deferred: cleanup policy could not finish.'
if [[ "$NOTIFY" == 0 ]]; then
  printf '%s\n' 'Owner notification deferred for the release summary.'
elif ! desk note "lava89 を更新: $NOTE https://lava89.lkjsxc.com" --from chatgpt-lkjstr; then
  end "SHIPPED $C sha256=$H current=$CURRENT; desk note failed$QUEUE_ERROR" 1
fi
[[ -z "$QUEUE_ERROR" ]] || end "SHIPPED $C sha256=$H current=$CURRENT baseline=$FIRST$QUEUE_ERROR" 1
end "SHIPPED $C sha256=$H current=$CURRENT baseline=$FIRST" 0
