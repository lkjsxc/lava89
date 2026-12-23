# Engine shipping

## Purpose
Keep deployment tied to tested source, the exact archive and observed HTTPS
bytes. The prescribed direction-folder wrapper delegates to `scripts/ship.sh`
in the current worktree. It never changes the host's management checkout.

## Recorded host rejection and correction
The independent host workflow records that the ce05e292 archive transferred on
2026-11-16, then the validator rejected it with
`Index needs JS and WASM references`. Its reproduction used the same
1,539,617-byte archive, SHA-256
`c5380f86904ddbf27e4017d139395fe0169e6be809dc2e2cf4785ae0cbc35b87`,
and reported no activated successor. This stream has not repeated that host
operation outside the prescribed ship command.

GitOps PR 103 records a bounded generated import/Worker/loader graph correction
for the host and guest validator. It accepts all 34 archive files without
changing the archive; missing dependencies, orphan WASM, unsafe paths, invalid
headers and comment/string/regex decoys fail. The graph has a 1,024-asset bound.
These are workflow claims, not a deployment receipt. The existing workflow requires
branch, PR, exact-commit CI, merge, main CI and the timer; no extra host repair is authorized.

## Source and activation order

From a clean branch rebased on `origin/main`, run its focused check and hand in the exact commit. Linked worktrees on the ship host share the queue.

```sh
scripts/ship.sh --hand-in -- git diff --check HEAD^1 HEAD
```

Hand-in runs the train's admission gates on a clean checkout and replaces older pending entries the train has yet to read.
The train installs root and web dependencies from the frozen lockfiles before running the focused check from the merged root.
It supplies the default wasm-bindgen path when unset. Install failures leave hand-ins queued. Include check-specific setup.
New hand-ins go in the next batch. The release worktree needs Linux, Python 3 and `/proc`.
The `lkjstr-train` Crew job runs `scripts/ship.sh --automatic` from the pinned
checkout every ten minutes. It skips an empty queue and uses commit subjects for the owner line.

```sh
setsid nohup /home/coder/workspace/lkjstr-direction-20261116/ship.sh \
  "One Japanese owner line" >/dev/null 2>&1 &
```
Each candidate takes one of three [functional lanes](verification.md), checkout and Cargo target locks, and the exclusive ship flock.
A failed attempt releases all locks before retry. Each automatic candidate has one eight-minute budget. The queue controller stays exclusive.
Each hand-in merges and runs its focused check in a disposable worktree on fetched `origin/main`.
Both admission paths run frontend static rules, `cargo fmt --all --check`, `pnpm check:repo`,
workspace Clippy with all targets and warnings denied, engine contract tests, and Vitest with frozen
dependencies. Vitest has five minutes and reports the first failed test.
A dropped slice sends an actionable blocked notice to the hand-in owner or to lead if the owner is closed.
An install failure or incomplete smoke verdict stops the train. Real smoke retries only failed scenarios against the same archive and sends
recovered flakes to lead. Mock smoke has 30 minutes as a hang guard and runs all steps once; on failure it builds
the exact shipping base and replays red steps with the candidate harness.
Both-red facts are admitted, named in `mock-base-verdict.json` with both reports,
and mailed to lead once per base and fact. Incomplete evidence stops without a drop.
A base-passed fact reruns its step once on the candidate's mock build; a clean rerun is admitted as a mailed `flake`.
Candidate-only failures, failed checks, builds, packages and repeated real smoke
failures split the candidate recursively.
Only an isolated failing entry is dropped. The train ships its first retained green candidate and leaves other entries queued.
The launcher pins the train controller and driver to its Git revision. The
driver loads the receipt, cleanup, archive and smoke helpers from the
candidate's Git object and retains the executed bytes.
Read the shared `tmp/ship.out` and `tmp/ship.log` after the train takes the lock.
A dry-run push checks authentication before the expensive gates. Explicit
`GH_CONFIG_DIR` and a login in the selected XDG directory keep precedence;
otherwise an existing home-directory gh login is selected. No credential is
copied, printed or stored in shipment evidence. The driver installs root
dependencies from the frozen lockfile for the copied package fixtures.
The driver installs frozen web dependencies, checks web code, and runs `pnpm smoke:mock` with a twelve-minute limit before packaging.
Isolated mock failures reach their authors by name. Combined failures reach lead even when both halves pass.
The driver retains the real archive and extracts regular files and directories to `served/`. Unsafe paths,
duplicates and other member types fail extraction. The smoke serves this
tree. Before smoke, after each drained attempt and before push, the driver
verifies the archive and manifest digests and checks the tree against the manifest.
A mismatch stops the shipment. The push names the pinned revision after a final
HEAD/clean assertion. A fetch must confirm exact main before any host operation.

Host transfer is digest checked. Only explicit lock-contention exit 75 is
retried. A transport error may have occurred after activation and is never
blindly retried. Failed or ambiguous results require the retained receipts;
a missing receipt does not establish that live stayed unchanged.

The deployment receipt must name the tested archive, a passed deployment, a
release ID, and the packaged index hash with the host's required health flags.
The separate verify receipt proves that reported index hash and health flags;
it does not independently bind an archive hash or current release ID.
The reported HTTPS checks cover the origin's own edge path, not an external
Internet path or an interactive browser session.

Each candidate keeps its revision, retained archive, `archive.sha256`, `served/`,
`served-manifest.json` (directory paths and file digests), `engine-package.log`,
executed helper bytes and hashes, receipts and summary under `tmp/ship-train-*/`.
The candidate's smoke writes to `smoke-1/` via an absolute `LKJSTR_SMOKE_OUTPUT` path.
A failed web check shows Biome errors first and keeps the full Biome log under the candidate directory.
The smoke supervisor starts the command in its own session. At 2400 seconds
it sends SIGTERM to that command group and preserves exit 124. It gives owned
processes 60 seconds to settle, then kills and reaps survivors, including
detached descendants. If any remain after five more seconds, shipping stops
without terminal status or a retry. The driver writes `evidence.sha256` after
all owned writers exit, then atomically publishes `status`.

Read `tmp/ship.out` with the selected candidate's `revision` and `scripts.sha256`.
Its `smoke-1/status` must be 0. Verify `smoke-1/evidence.sha256` from within that
directory and read its `smoke-real/report.json`. Require every check in the
pinned inventory to pass, with empty `errors` and `failures`.
Each attempt keeps `stdout`, `stderr`, progress and any DOM captures.
The harness appends labels and stacks to `smoke-real-failures.jsonl` before capturing the DOM.
Verified shipments always enqueue [Nostr release evidence](nostr-operations.md); only `LKJSTR_SHIP_NOTIFY=0` skips the owner line.
`SHIPPED ...; desk note failed` records a successful release with a notification failure.

After live verification, the driver records the time and full source revision
in `lkjstr-last-ship`. The train pushes the next annotated `v0.4.x` installer
tag and mails owners the release ID and tag, with `lead` as the closed-owner fallback.
Reruns retry failed tags and notices. A `command_id_conflict` refusal clears the notice and entry.
If publication started and there is no verified summary, the train stops for
the release operator to reconcile remote main and the actual host receipts.
Keep the named evidence directory until publication and mail finish.

## First schema-2 rollback baseline

The account-store correction preserves existing rows while moving IndexedDB
from schema 1 to 2 to fence obsolete whole-snapshot writers. The old live
541e4a1e runtime cannot open that newer schema; retaining its files alone is not
an operational rollback for a browser that has migrated.

For the first tested account-safe shipment, append
`--establish-rollback-baseline` to the command above. It deploys and verifies
the exact same archive twice through the normal host CLI. The second receipt
must name the first verified release as its predecessor and identify a
different successor. A same-release receipt cannot certify a rollback target.
One owner note is sent. The ordinary rollback target then contains the
verified schema-2 runtime before a subsequent performance shipment.
This establishes a compatible baseline, not a distinct earlier feature set.

If the second deployment fails, no completed-baseline note or successful
timestamp is written. The first safe release is the expected recovery target;
the result says that the baseline is incomplete. Inspect retained evidence
before retrying. Do not activate the schema-1 predecessor for migrated users.
Browser data is never deleted to make a rollback fit.

## Observed account-safe activation (2026-11-17)

At 02:07 UTC the prescribed 07e88178 release passed all seven gates and
548 real interface checks, then deployed and verified two compatible schema-2
releases. Archive SHA-256: eb633111cf2c00df656bf7bbbc396d695b00df51a61796d9a244214b91c311cb.
Index SHA-256: fa3286676dd34d61f91a2e5d060123b7a0ec3fee18a1cdf5184f3e8c0ac16468.
Current release d709e49012af410685572170253e927b; compatible rollback
9528fe7103b7462387235d47ec579285. Exact gate/HTTPS receipts remain
in tmp/ship-20261117T015825Z-386270/.

`tmp/account-release-observed-ship-07e88178.json` binds the receipts, archive,
smoke report and stamp after a queued attempt replaced the shared `ship.out`.
Its hash is `89a404997f21484938e99ab3d5c5910082988f63f9c8c9b015f595884ebf9763`.
The deployed WASM hash is
`59e2121a2dfc9c5c2f1e10963edf65f0f18c4fed0d5f86e0f4f0a1869c727cc5`.
The host receipts report `external_dns_tls_browser_verified` as `false`.
The local observation used the receipts' edge checks and recorded release IDs.

## Resource ownership

Builds and native tests stay at four jobs/threads. Development/test debug
information and incremental artifacts are disabled; release settings stay
unchanged. Each hand-in or candidate locks the launcher's physical Cargo
target (default `target/`) across producers and consumers. Use separate
warm targets for concurrent work. Each run owns its temp and browser data.

The cleanup helper performs no process scan, Cargo invocation or deletion.
Any later maintenance must be separately coordinated with every target user.
The ship command never removes another worktree or an active proof's package.

## Local regression evidence

`pnpm test:quiet` and the full verification gates run `scripts/ship.test.mjs`.
The suite executes the actual shell against isolated Git repositories, owned
archive copies and simulated commands. It makes no
actual SSH, Desk, Cargo or browser calls and does not push the project.
The watchdog fixture checks that a SIGTERM survivor can finish writing, that
it and its detached child are reaped before hashing, and that an unrelated
process receives no signal across both retry outcomes. The inherited SIGCHLD
case checks that both failed child exits reach the wrapper before push or deploy.
Archive fixtures check one transferred build across retries, nonregular member
refusal, and detection of served tree or manifest changes.

Train cases cover FIFO admission, repository and contract validation, candidate
failures, automatic locks, and notice retries and fallback without a second ship.

Evidence in `tmp/ship-safety-proof/` is bound by
`snapshot-order-handoff.json`, SHA-256
`ff3bfc700a2c8541b2c681a28498bd58c9e6e2b78b7ad885fccb274c6fd78970`.
The final report hash is
`a95da910d5106d55dcedc2a536694c28badbe13bdbfe491572ba585b3a145932`.
The former cadence guard's retained `cadence-handoff.json` hash is
`c911189bf4f31019ce69f8dd722b560f3c0ac0a4ec3a1010e4991a44d679013a`;
`cadence.json` is
`1eb918e90bcf0c687253a92a08ef38e1b7d702c522322fac64f6ef06ebca745c`.

Four synthetic authentication cases cover default fallback, explicit GH
configuration, selected XDG credentials and missing credentials before costly
gates. The original report is `tmp/ship-rebase-proof/tests.json`.
The account runtime has separate completed [production proof](engine-availability-verification.md).
Retain live receipts and compatible release IDs.
