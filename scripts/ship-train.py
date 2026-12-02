"""Assemble queued branches and admit one exactly tested release."""

import contextlib
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import types


ROOT = Path.cwd()
CONTROL = sys.argv[1]
STATE = Path(os.environ.get("LKJSTR_SHIP_STATE_DIR", Path.home() / ".local/state")).resolve()
os.environ["LKJSTR_SHIP_STATE_DIR"] = str(STATE)
os.environ["GIT_TERMINAL_PROMPT"] = "0"
os.environ.update(CARGO_BUILD_JOBS="4", RUST_TEST_THREADS="4")
home_gh = Path.home() / ".config/gh"
xdg_gh = Path(os.environ.get("XDG_CONFIG_HOME", home_gh.parent)) / "gh"
if not os.environ.get("GH_CONFIG_DIR") and not (xdg_gh / "hosts.yml").is_file() and (home_gh / "hosts.yml").is_file():
    os.environ["GH_CONFIG_DIR"] = str(home_gh)
helpers = subprocess.check_output(["git", "show", f"{CONTROL}:scripts/ship-queue.py"], text=True)
q = types.ModuleType("ship_queue")
exec(compile(helpers, "scripts/ship-queue.py", "exec"), q.__dict__)
QUEUE = Path(q.git("rev-parse", "--path-format=absolute", "--git-common-dir")) / "lkjstr-train"
TEMP = ROOT / "tmp"
USAGE = "Usage: scripts/ship.sh --hand-in -- CHECK [ARG ...] | --automatic | 'owner note' [--establish-rollback-baseline]"
CANDIDATE_GATES = {"pnpm check", "pnpm build:real", "pnpm package", "pnpm smoke:served"}


def say(message):
    print(message, flush=True)


def result(message):
    temporary = TEMP / "ship.out.tmp"
    temporary.write_text(message + "\n")
    temporary.replace(TEMP / "ship.out")
    say(message)


def reject(entry, why, evidence):
    q.notice(QUEUE, entry, "fyi", f"lava89 train dropped {entry['branch']} ({entry['revision']}): {why}. "
                                  f"Evidence: {evidence}. Rebase, fix and hand in a new revision.")
    say(f"Dropped {entry['branch']}: {why} ({evidence})")


def admission_failure(work, log, evidence):
    gates = (
        ("frontend static check", 300, ("node", "web/scripts/check.ts", "--static-only")),
        ("pnpm check:repo", 1800, ("pnpm", "check:repo")),
        ("pnpm install --frozen-lockfile (root)", 300, ("pnpm", "install", "--frozen-lockfile")),
        ("engine contract check", 300, ("node", "--test", "scripts/engine-contract.test.mjs")),
    )
    for name, seconds, args in gates:
        log.write(f"Admission: {name}\n")
        log.flush()
        gate = q.command("timeout", str(seconds), *args, cwd=work, stdout=log, stderr=log)
        if gate.returncode == 1 and args[:2] != ("pnpm", "install"):
            return f"{name} failed after merge"
        if gate.returncode:
            raise ValueError(f"{name} stopped admission (exit {gate.returncode}); see {evidence}.")
    return None


def assemble(work, base, entries, output):
    q.git("checkout", "--detach", "-q", base, cwd=work)
    accepted = []
    with (output / "admission.log").open("w") as log:
        for entry in entries:
            revision = entry["revision"]
            prior = q.git("rev-parse", "HEAD", cwd=work)
            log.write(f"\n{entry['branch']} {revision}: {entry['check']!r}\n")
            log.flush()
            evidence = output / "admission.log"
            if q.command("git", "merge-base", "--is-ancestor", revision, prior, cwd=work).returncode == 0:
                reject(entry, "revision is already in the assembled source", evidence)
                continue
            merge = q.command("git", "merge", "--no-ff", "-m", f"Train: {entry['branch']}", revision,
                              cwd=work, stdout=log, stderr=log)
            if merge.returncode:
                if not q.git("diff", "--name-only", "--diff-filter=U", cwd=work):
                    raise ValueError(f"Cannot merge {entry['branch']}; see {evidence}.")
                q.git("merge", "--abort", cwd=work)
                reject(entry, "merge conflict", evidence)
                continue
            merged = q.git("rev-parse", "HEAD", cwd=work)
            check = q.command("timeout", "1800", *entry["check"], cwd=work, stdout=log, stderr=log)
            if check.returncode or q.git("rev-parse", "HEAD", cwd=work) != merged or q.git("status", "--porcelain", cwd=work):
                why = f"focused check failed or modified the checkout (exit {check.returncode})"
            else:
                why = admission_failure(work, log, evidence)
                if q.git("rev-parse", "HEAD", cwd=work) != merged or q.git("status", "--porcelain", cwd=work):
                    why = "admission checks modified the checkout"
                if not why:
                    accepted.append(entry)
                    continue
            q.git("reset", "--hard", prior, cwd=work)
            q.git("clean", "-fd", cwd=work)
            reject(entry, why, evidence)
    return accepted


def candidate(stack, work, base, entries, output, note, mode):
    output.mkdir()
    accepted = assemble(work, base, entries, output)
    if not accepted:
        return [], None, None
    revision = q.git("rev-parse", "HEAD", cwd=work)
    # At bootstrap a half may omit the train implementation. Use the pinned train driver in all cases.
    driver = q.git("show", f"{CONTROL}:scripts/ship-run.sh")
    point_at_log(output)
    note = note or q.owner_note(base, accepted, work)
    process = subprocess.Popen(["/bin/bash", "-c", driver, "ship-run", note, mode, str(work), revision,
                                str(output), CONTROL], text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    stack.callback(process.wait)
    stack.callback(process.stdout.close)
    stack.callback(process.stdin.close)
    say(f"Checking {len(accepted)} branch(es) at {revision}. Evidence: {output}")
    reply = process.stdout.readline().rstrip("\n")
    verdict, _, detail = reply.partition(" ")
    if verdict == "FAILED" and detail in CANDIDATE_GATES and process.wait() == 1:
        return accepted, None, f"{detail} failed"
    if verdict != "READY" or not detail:
        summary = output / "ship.out"
        reason = summary.read_text().strip() if summary.exists() else ""
        raise ValueError(f"{reason or 'Candidate did not reach a terminal gate verdict.'} See {output / 'ship.log'}.")
    return accepted, (revision, Path(detail), process), None


def point_at_log(output):
    temporary = TEMP / "ship.log.tmp"
    temporary.unlink(missing_ok=True)
    temporary.symlink_to(output / "ship.log")
    temporary.replace(TEMP / "ship.log")


def release(work, accepted, ready):
    revision, run, process = ready
    tag = q.next_tag(revision)
    q.git("checkout", "--detach", "-q", revision, cwd=work)
    journal = dict(revision=revision, run=str(run), tag=tag, entries=accepted)
    q.write_json(QUEUE / "publishing.json", journal)
    point_at_log(run.parent)
    process.stdin.write("publish\n")
    process.stdin.flush()
    status = process.wait()
    if not (run / "publication-started").exists():
        (QUEUE / "publishing.json").unlink()
        raise ValueError(f"Publication stopped before the main push. See {run.parent / 'ship.out'}.")
    completion = finish(journal)
    if status:
        say((run.parent / "ship.out").read_text().strip())
    return status or completion


def finish(journal):
    try:
        result(q.finish_release(QUEUE, journal))
        return 0
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        run = Path(journal["run"])
        if (run / "summary").exists():
            result(f"Live verified at {journal['revision']}; installer publication pending. Evidence: {run}. {error}")
        else:
            result(f"Train publication unresolved. {error}")
        return 1


def run(note, mode):
    TEMP.mkdir(exist_ok=True)
    if q.git("status", "--porcelain") or q.git("rev-parse", "HEAD") != CONTROL:
        raise ValueError("Start the train from its clean pinned checkout.")
    journal = QUEUE / "publishing.json"
    if journal.exists():
        pending = q.read_json(journal)
        if (Path(pending["run"]) / "publication-started").exists():
            status = finish(pending)
            return status or bool(q.send_notices(QUEUE))
        journal.unlink()
    q.send_notices(QUEUE)
    with q.lock(QUEUE / "hand-in.lock"):
        entries = [q.read_json(path) for path in q.entries(QUEUE) if not (QUEUE / f"notice-{path.stem}.json").exists()]
    if not entries:
        result("No branches ready for the lava89 train.")
        return bool(q.send_notices(QUEUE))
    q.git("fetch", "-q", "origin", "main")
    base = q.git("rev-parse", "FETCH_HEAD")
    prefix = time.strftime("ship-train-%Y%m%dT%H%M%SZ-", time.gmtime())
    evidence = Path(tempfile.mkdtemp(prefix=prefix, dir=TEMP))
    work = evidence / "checkout"
    q.git("worktree", "add", "--detach", "-q", str(work), base)
    try:
        with contextlib.ExitStack() as stack:
            accepted, ready, failure = candidate(stack, work, base, entries, evidence / "full", note, mode)
            if failure and len(accepted) > 1:
                halves = (accepted[:(len(accepted) + 1) // 2], accepted[(len(accepted) + 1) // 2:])
                red_halves = []
                for label, half in zip(("first-half", "second-half"), halves):
                    output = evidence / label
                    checked, green, half_failure = candidate(stack, work, base, half, output, note, mode)
                    if half_failure:
                        red_halves.append((checked, half_failure, output))
                    if green and not ready:
                        accepted, ready = checked, green
                for checked, half_failure, output in red_halves:
                    for entry in checked:
                        reject(entry, f"{half_failure} for its half", output)
            elif failure:
                reject(accepted[0], failure, evidence / "full")
            status = release(work, accepted, ready) if ready else 1
            if not ready:
                result(f"NOT SHIPPED: no green candidate. Evidence: {evidence}")
    finally:
        q.git("worktree", "remove", "--force", str(work))
        mail_errors = q.send_notices(QUEUE)
        if mail_errors:
            say(f"Pending crew notices for {', '.join(mail_errors)}. Run the train again to retry delivery.")
    return status or bool(mail_errors)


def main(args):
    QUEUE.mkdir(mode=0o700, exist_ok=True)
    if len(args) >= 3 and args[:2] == ["--hand-in", "--"]:
        q.hand_in(QUEUE, args[2:])
        return 0
    if args == ["--automatic"]:
        if not q.awaiting_train(QUEUE):
            say("No hand-ins or unfinished publication for the lava89 train.")
            return 0
        return q.with_ship_locks(q.git("show", f"{CONTROL}:scripts/ship-train.py"), STATE, CONTROL, "", "", True)
    if len(args) == 5 and args[0] == "--wait-for-ship-flock":
        return q.wait_for_ship_flock(STATE, sys.argv[0], CONTROL, *args[1:])
    if len(args) == 3 and args[0] == "--locked":
        try:
            return run(*args[1:])
        except (OSError, ValueError, subprocess.CalledProcessError) as error:
            result(f"Train stopped: {error}")
            return 1
    if args and args[0] and not args[0].startswith("-") and args[1:] in ([], ["--establish-rollback-baseline"]):
        return q.with_ship_locks(q.git("show", f"{CONTROL}:scripts/ship-train.py"), STATE, CONTROL,
                                 args[0], args[1] if len(args) == 2 else "", False)
    raise ValueError(USAGE)


try:
    sys.exit(main(sys.argv[2:]))
except (OSError, ValueError, subprocess.CalledProcessError) as error:
    sys.exit(str(error))
