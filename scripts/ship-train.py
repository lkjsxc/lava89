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
USAGE = "Usage: scripts/ship.sh --hand-in -- CHECK [ARG ...] | scripts/ship.sh 'owner note' [--establish-rollback-baseline]"


def say(message):
    print(message, flush=True)


def result(message):
    temporary = TEMP / "ship.out.tmp"
    temporary.write_text(message + "\n")
    temporary.replace(TEMP / "ship.out")
    say(message)


def reject(entry, why, evidence):
    q.notice(QUEUE, entry, "fyi", f"lkjstr train dropped {entry['branch']} ({entry['revision']}): {why}. "
                                  f"Evidence: {evidence}. Rebase, fix and hand in a new revision.")
    say(f"Dropped {entry['branch']}: {why} ({evidence})")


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
                q.git("reset", "--hard", prior, cwd=work)
                q.git("clean", "-fd", cwd=work)
                reject(entry, f"focused check failed or modified the checkout (exit {check.returncode})", evidence)
                continue
            accepted.append(entry)
    return accepted


def candidate(stack, work, base, entries, output, note, mode):
    output.mkdir()
    accepted = assemble(work, base, entries, output)
    if not accepted:
        return [], None
    revision = q.git("rev-parse", "HEAD", cwd=work)
    # At bootstrap a half may omit the train implementation. Use the pinned train driver in all cases.
    driver = q.git("show", f"{CONTROL}:scripts/ship-run.sh")
    point_at_log(output)
    process = subprocess.Popen(["/bin/bash", "-c", driver, "ship-run", note, mode, str(work), revision,
                                str(output), CONTROL], text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    stack.callback(process.wait)
    stack.callback(process.stdout.close)
    stack.callback(process.stdin.close)
    say(f"Checking {len(accepted)} branch(es) at {revision}. Evidence: {output}")
    reply = process.stdout.readline().rstrip("\n")
    if reply == "SMOKE-FAILED" and process.wait() == 1:
        return accepted, None
    if not reply.startswith("READY "):
        raise ValueError(f"Candidate did not reach a terminal browser verdict. See {output / 'ship.out'} and ship.log.")
    return accepted, (revision, Path(reply[6:]), process)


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
        result("No branches ready for the lkjstr train.")
        return bool(q.send_notices(QUEUE))
    q.git("fetch", "-q", "origin", "main")
    base = q.git("rev-parse", "FETCH_HEAD")
    prefix = time.strftime("ship-train-%Y%m%dT%H%M%SZ-", time.gmtime())
    evidence = Path(tempfile.mkdtemp(prefix=prefix, dir=TEMP))
    work = evidence / "checkout"
    q.git("worktree", "add", "--detach", "-q", str(work), base)
    try:
        with contextlib.ExitStack() as stack:
            accepted, ready = candidate(stack, work, base, entries, evidence / "full", note, mode)
            if accepted and not ready and len(accepted) > 1:
                halves = (accepted[:(len(accepted) + 1) // 2], accepted[(len(accepted) + 1) // 2:])
                for label, half in zip(("first-half", "second-half"), halves):
                    output = evidence / label
                    checked, green = candidate(stack, work, base, half, output, note, mode)
                    if checked and not green:
                        for entry in checked:
                            reject(entry, "browser smoke failed for its half", output)
                    if green and not ready:
                        accepted, ready = checked, green
            elif accepted and not ready:
                reject(accepted[0], "browser smoke failed", evidence / "full")
            status = release(work, accepted, ready) if ready else 1
            if not ready:
                result(f"NOT SHIPPED: no green candidate. Evidence: {evidence}")
    finally:
        q.git("worktree", "remove", "--force", str(work))
        mail_errors = q.send_notices(QUEUE)
        if mail_errors:
            say(f"Pending crew notices for {', '.join(mail_errors)}. Run the train again to retry delivery.")
    return status or bool(mail_errors)


def locked(note, mode):
    STATE.mkdir(parents=True, exist_ok=True)
    code = q.git("show", f"{CONTROL}:scripts/ship-train.py")
    with tempfile.TemporaryDirectory(prefix="lkjstr-lock-") as directory:
        marker = Path(directory) / "acquired"
        controller = Path(directory) / "ship-train.py"
        controller.write_text(code + "\n")
        controller.chmod(0o400)
        until = time.monotonic() + 7200
        while (remaining := int(until - time.monotonic())) > 0:
            acquired = q.command("crew", "lock", "--wait", str(remaining), "lkjstr-quiet", "--",
                                 "crew", "lock", "--wait", "0", "lkjstr-browser", "--",
                                 "/bin/bash", "-c", 'touch "$1" && shift && exec "$@"', "ship-lock", str(marker),
                                 "flock", "-w", str(remaining), str(STATE / "lkjstr-ship.lock"),
                                 "python3", "-I", str(controller), CONTROL, "--locked", note, mode)
            if marker.exists():
                return acquired.returncode
            if acquired.returncode != 1:
                raise ValueError("Could not acquire the shared lkjstr locks.")
            time.sleep(5)
    raise ValueError("Timed out acquiring the shared lkjstr locks.")


def main(args):
    QUEUE.mkdir(mode=0o700, exist_ok=True)
    if len(args) >= 3 and args[:2] == ["--hand-in", "--"]:
        q.hand_in(QUEUE, args[2:])
        return 0
    if len(args) == 3 and args[0] == "--locked":
        try:
            return run(*args[1:])
        except (OSError, ValueError, subprocess.CalledProcessError) as error:
            result(f"Train stopped: {error}")
            return 1
    if args and args[0] and not args[0].startswith("-") and args[1:] in ([], ["--establish-rollback-baseline"]):
        return locked(args[0], args[1] if len(args) == 2 else "")
    raise ValueError(USAGE)


try:
    sys.exit(main(sys.argv[2:]))
except (OSError, ValueError, subprocess.CalledProcessError) as error:
    sys.exit(str(error))
