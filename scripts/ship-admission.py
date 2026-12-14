"""Shared admission gates and the hand-in transaction."""

import contextlib
import fcntl
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import time
import uuid


VITEST = ("pnpm", "exec", "vitest", "run")
CLIPPY = ("cargo", "clippy", "--workspace", "--all-targets", "--", "-D", "warnings")
INSTALL_ROOT = ("pnpm install --frozen-lockfile (root)", 300, ".", ("pnpm", "install", "--frozen-lockfile"))
INSTALL_WEB = ("pnpm install --frozen-lockfile (web)", 300, "web", ("pnpm", "install", "--frozen-lockfile"))
GATES = (
    ("frontend static check", 300, ".", ("node", "web/scripts/check.ts", "--static-only")),
    ("cargo fmt", 300, ".", ("cargo", "fmt", "--all", "--check")),
    ("pnpm check:repo", 1800, ".", ("pnpm", "check:repo")),
    ("cargo clippy", 1800, ".", CLIPPY),
    INSTALL_ROOT,
    ("engine contract check", 300, ".", ("node", "--test", "scripts/engine-contract.test.mjs")),
    INSTALL_WEB,
    ("web unit tests (Vitest)", 300, "web", VITEST),
)


def run_vitest(seconds, work, log):
    with tempfile.TemporaryDirectory(prefix="ship-vitest-") as directory:
        report = Path(directory) / "results.json"
        status = q.command("timeout", str(seconds), *VITEST, "--reporter=default", "--reporter=json",
                           f"--outputFile.json={report}", cwd=work, stdout=log, stderr=log).returncode
        if status == 1:
            # Startup and collection failures can exit without an assertion result.
            with contextlib.suppress(FileNotFoundError, json.JSONDecodeError):
                for suite in q.read_json(report)["testResults"]:
                    for test in suite["assertionResults"]:
                        if test["status"] == "failed":
                            return status, ": " + " ".join(test["fullName"].split())
        return status, ""


def first_failure(work, log, gates=GATES):
    for name, seconds, directory, args in gates:
        log.write(f"Admission: {name}\n")
        log.flush()
        test_detail = ""
        if args == VITEST:
            status, test_detail = run_vitest(seconds, work / directory, log)
        else:
            status = q.command("timeout", str(seconds), *args, cwd=work / directory, stdout=log, stderr=log).returncode
        if status:
            # Cargo reports a Clippy diagnostic failure with exit 101.
            check_failure = 101 if args == CLIPPY else 1
            return name, status, status == check_failure and args[:2] != ("pnpm", "install"), test_detail
    return None


def prepare_focus(work, log, evidence):
    failure = first_failure(work, log, (INSTALL_ROOT, INSTALL_WEB))
    if failure:
        name, status, _, _ = failure
        raise ValueError(f"{name} stopped admission (exit {status}); see {evidence}.")


def failure_after_merge(work, log, evidence):
    gates = (gate for gate in GATES if gate not in (INSTALL_ROOT, INSTALL_WEB))
    failure = first_failure(work, log, gates)
    if not failure:
        return None
    name, status, drop, test_detail = failure
    if drop:
        return f"{name} failed after merge{test_detail}"
    raise ValueError(f"{name} stopped admission (exit {status}); see {evidence}.")


def clean_revision(work, revision):
    return q.git("rev-parse", "HEAD", cwd=work) == revision and not q.git("status", "--porcelain", cwd=work)


def preflight(temp, revision, state):
    temp.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="ship-hand-in-", dir=temp) as directory:
        work = Path(directory) / "checkout"
        evidence = work.parent / "admission.log"
        q.git("worktree", "add", "--detach", "-q", str(work), revision)
        try:
            if not clean_revision(work, revision):
                raise ValueError("Hand-in admission requires a clean pinned checkout.")
            started = time.monotonic()
            target = Path(os.environ["CARGO_TARGET_DIR"])
            with q.gate.lease(state, work, target, time.monotonic() + 7200), evidence.open("w") as log:
                failure = first_failure(work, log)
            if failure:
                name, status, _, test_detail = failure
                with evidence.open("rb") as log:
                    log.seek(max(0, evidence.stat().st_size - 8192))
                    tail = log.read().decode(errors="replace").splitlines()[-20:]
                print(f"Hand-in refused: {name} failed (exit {status}){test_detail}.", file=sys.stderr)
                raise ValueError("\n".join(tail))
            if not clean_revision(work, revision):
                raise ValueError("Hand-in admission checks modified the checkout.")
            print(f"Hand-in admission passed in {time.monotonic() - started:.2f}s.", flush=True)
        finally:
            q.git("worktree", "remove", "--force", str(work))


@contextlib.contextmanager
def train_snapshot(queue):
    # The descriptor releases the snapshot lease even if the controller is killed.
    with (queue / "snapshot.lock").open("a+") as lease:
        with q.lock(queue / "hand-in.lock"):
            fcntl.flock(lease, fcntl.LOCK_EX | fcntl.LOCK_NB)
            items = [q.read_json(path) for path in q.entries(queue) if not notice_pending(queue, path.stem)]
            lease.seek(0)
            lease.truncate()
            json.dump([entry["id"] for entry in items], lease)
            lease.flush()
        yield items


def notice_pending(queue, entry_id):
    return (queue / f"notice-{entry_id}.json").exists()


def protected_entries(queue, state, pending):
    with (queue / "snapshot.lock").open("a+") as lease:
        try:
            fcntl.flock(lease, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            lease.seek(0)
            return set(json.load(lease))
    # A controller pinned before snapshot leases existed may still hold the ship lock.
    with contextlib.suppress(FileNotFoundError):
        with (state / "lkjstr-ship.lock").open("r") as stream:
            try:
                fcntl.flock(stream, fcntl.LOCK_SH | fcntl.LOCK_NB)
            except BlockingIOError:
                return {entry["id"] for entry in pending}
    with contextlib.suppress(FileNotFoundError):
        return {entry["id"] for entry in q.read_json(queue / "publishing.json")["entries"]}
    return set()


def supersede(queue, state, pending, branch):
    protected = protected_entries(queue, state, pending)
    for entry in pending:
        entry_id = entry["id"]
        if entry["branch"] == branch and entry_id not in protected and not notice_pending(queue, entry_id):
            q.remove_entry(queue, entry)
            print(f"Superseded {entry_id} ({entry['revision']})", flush=True)


def hand_in(queue, state, temp, revision, check):
    if not clean_revision(None, revision):
        raise ValueError("Commit the branch before handing it in.")
    branch = q.git("symbolic-ref", "--short", "HEAD")
    q.git("fetch", "-q", "origin", "main")
    base = q.git("rev-parse", "FETCH_HEAD")
    if revision == base or q.command("git", "merge-base", "--is-ancestor", base, revision).returncode:
        raise ValueError("Rebase the branch on origin/main and hand in a new revision.")
    owner = q.read("crew", "whoami")
    if owner == "unknown" or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*(?::[A-Za-z0-9][A-Za-z0-9_.-]*)?", owner):
        raise ValueError("Cannot identify the submitting crew seat.")
    preflight(temp, revision, state)
    queue.mkdir(mode=0o700, exist_ok=True)
    with q.lock(queue / "hand-in.lock"):
        if not clean_revision(None, revision) or q.git("symbolic-ref", "--short", "HEAD") != branch:
            raise ValueError("Branch changed during hand-in admission. Hand in the current revision.")
        pending = [q.read_json(path) for path in q.entries(queue)]
        if any(entry["revision"] == revision for entry in pending):
            raise ValueError(f"Already handed in {revision}.")
        latest = int(pending[-1]["id"].split("-", 1)[0]) if pending else 0
        ordinal = max(time.time_ns(), latest + 1)
        entry_id = f"{ordinal:020}-{uuid.uuid4().hex}"
        ref = f"refs/lkjstr/train/{entry_id}"
        q.git("update-ref", ref, revision)
        try:
            q.write_json(queue / f"{entry_id}.json", dict(id=entry_id, owner=owner, branch=branch,
                                                          revision=revision, check=check))
        except OSError:
            q.git("update-ref", "-d", ref, revision)
            raise
        supersede(queue, state, pending, branch)
    print(f"Handed in {branch} {revision} as {entry_id} for {owner}.", flush=True)
