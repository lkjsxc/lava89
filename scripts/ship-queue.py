"""Local FIFO, owner notices, and recoverable native tag publication."""

import contextlib
import fcntl
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
import uuid


AUTOMATIC_LOCK_WAIT = 8 * 60


def command(*args, cwd=None, **options):
    return subprocess.run(args, cwd=cwd, text=True, **options)


def read(*args, cwd=None):
    return command(*args, cwd=cwd, stdout=subprocess.PIPE, check=True).stdout.strip()


def git(*args, cwd=None):
    return read("git", *args, cwd=cwd)


def write_json(path, value):
    temporary = path.with_suffix(".tmp")
    with temporary.open("w") as stream:
        json.dump(value, stream)
        stream.flush()
        os.fsync(stream.fileno())
    temporary.replace(path)


def read_json(path):
    return json.loads(path.read_text())


@contextlib.contextmanager
def lock(path):
    with path.open("a") as stream:
        fcntl.flock(stream, fcntl.LOCK_EX)
        yield


def entries(queue):
    return sorted(queue.glob("[0-9]*-*.json"))


def awaiting_train(queue):
    return bool(entries(queue) or any(queue.glob("notice-*.json")) or (queue / "publishing.json").exists())


def ship_flock(state, wait, controller, control, marker, note, mode):
    return ("flock", "-w", wait, str(state / "lkjstr-ship.lock"),
            "/bin/bash", "-c", 'touch "$1" && shift && exec "$@"', "ship-lock", str(marker),
            "python3", "-I", str(controller), control, "--locked", note, mode)


def wait_for_ship_flock(state, controller, control, until, marker, note, mode):
    # Quiet and browser acquisition have already used part of the budget.
    remaining = float(until) - time.monotonic()
    if remaining <= 0:
        return 1
    args = ship_flock(state, f"{remaining:.3f}", controller, control, marker, note, mode)
    os.execvp(args[0], args)


def with_ship_locks(code, state, control, note, mode, automatic):
    state.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="lava89-lock-") as directory:
        marker = Path(directory) / "acquired"
        controller = Path(directory) / "ship-train.py"
        controller.write_text(code + "\n")
        controller.chmod(0o400)
        until = time.monotonic() + (AUTOMATIC_LOCK_WAIT if automatic else 7200)
        while (remaining := int(until - time.monotonic())) > 0:
            wait = str(remaining)
            if automatic:
                ship = ("python3", "-I", str(controller), control, "--wait-for-ship-flock",
                        str(until), str(marker), note, mode)
            else:
                ship = ship_flock(state, wait, controller, control, marker, note, mode)
            acquired = command("crew", "lock", "--wait", wait, "lkjstr-quiet", "--",
                               "crew", "lock", "--wait", "0", "lkjstr-browser", "--", *ship)
            if marker.exists():
                return acquired.returncode
            if acquired.returncode != 1:
                raise ValueError("Could not acquire the shared lava89 locks.")
            # Browser is always a try-lock. Release quiet before retrying it.
            time.sleep(min(5, max(0, until - time.monotonic())) if automatic else 5)
    if automatic:
        print("Train deferred while a shared release lock is busy.", flush=True)
        return 0
    raise ValueError("Timed out acquiring the shared lava89 locks.")


def owner_note(base, accepted, work):
    subjects = {}
    for entry in accepted:
        history = git("log", "--topo-order", "--reverse", "--format=%H %s", f"{base}..{entry['revision']}", cwd=work)
        for line in history.splitlines():
            revision, _, subject = line.partition(" ")
            subjects[revision] = subject.strip() or revision[:8]
    return "、".join(subjects.values())


def hand_in(queue, check):
    if git("status", "--porcelain"):
        raise ValueError("Commit the branch before handing it in.")
    branch = git("symbolic-ref", "--short", "HEAD")
    git("fetch", "-q", "origin", "main")
    revision = git("rev-parse", "HEAD")
    base = git("rev-parse", "FETCH_HEAD")
    if revision == base or command("git", "merge-base", "--is-ancestor", base, revision).returncode:
        raise ValueError("Rebase the branch on origin/main and hand in a new revision.")
    owner = read("crew", "whoami")
    if owner == "unknown" or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*(?::[A-Za-z0-9][A-Za-z0-9_.-]*)?", owner):
        raise ValueError("Cannot identify the submitting crew seat.")
    with lock(queue / "hand-in.lock"):
        pending = entries(queue)
        if any(read_json(path)["revision"] == revision for path in pending):
            raise ValueError(f"Already handed in {revision}.")
        latest = int(pending[-1].name.split("-", 1)[0]) if pending else 0
        ordinal = max(time.time_ns(), latest + 1)
        entry_id = f"{ordinal:020}-{uuid.uuid4().hex}"
        git("update-ref", f"refs/lkjstr/train/{entry_id}", revision)
        write_json(queue / f"{entry_id}.json", dict(id=entry_id, owner=owner, branch=branch,
                                                     revision=revision, check=check))
    print(f"Handed in {branch} {revision} as {entry_id} for {owner}.", flush=True)


def notice(queue, entry, kind, message):
    write_json(queue / f"notice-{entry['id']}.json", dict(entry=entry, kind=kind, message=message))


def send_notice(delivery_id, kind, owner, message):
    sent = command("crew", "send", "--id", delivery_id, "--kind", kind, owner, message,
                   stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    if sent.stdout:
        print(sent.stdout, file=sys.stderr if sent.returncode else sys.stdout, end="", flush=True)
    return sent


def stream_closed(sent):
    try:
        receipt = json.loads(sent.stdout)
    except json.JSONDecodeError:
        return False
    return isinstance(receipt, dict) and receipt.get("outcome") == "refused" and receipt.get("reason") == "stream_closed"


def send_notices(queue):
    errors = []
    for path in sorted(queue.glob("notice-*.json")):
        item = read_json(path)
        entry = item["entry"]
        entry_id = entry["id"]
        owner = entry["owner"]
        delivery_id = f"lkjstr-train-{entry_id}"
        result = send_notice(delivery_id, item["kind"], owner, item["message"])
        if result.returncode and owner != "lead" and stream_closed(result):
            result = send_notice(f"{delivery_id}-lead", item["kind"], "lead",
                                 f"Train notice for closed owner {owner}: {item['message']}")
        if result.returncode:
            errors.append(owner)
            continue
        # The notice protects the entry from another train until delivery succeeds.
        with lock(queue / "hand-in.lock"):
            git("update-ref", "-d", f"refs/lkjstr/train/{entry_id}", entry["revision"])
            (queue / f"{entry_id}.json").unlink(missing_ok=True)
            path.unlink()
    return errors


def remote_tags():
    rows = git("ls-remote", "--tags", "--refs", "origin", "refs/tags/v*")
    return [line.split()[1].removeprefix("refs/tags/") for line in rows.splitlines()]


def next_tag(revision):
    workflow = ".github/workflows/native-release.yml"
    if not git("ls-tree", revision, workflow):
        raise ValueError("The candidate lacks the native installer release workflow.")
    remote = remote_tags()
    used = remote + git("tag", "--list", "v0.4.*").splitlines()
    patch = max((int(tag[5:]) for tag in used if re.fullmatch(r"v0\.4\.[0-9]{1,5}", tag)), default=-1) + 1
    tag = f"v0.4.{patch}"
    native = git("show", f"{revision}:scripts/native-release.py")
    native = "__file__ = 'scripts/native-release.py'\n" + native
    if command("python3", "-I", "-c", native, "check-newer", tag, input="\n".join(remote)).returncode:
        raise ValueError(f"Installer version preflight failed for {tag}.")
    return tag


def finish_release(queue, journal):
    receipt = Path(journal["run"]) / "summary"
    if not receipt.exists():
        raise ValueError(f"Publication is unresolved. Inspect {receipt.parent} and the live release before retrying.")
    summary = dict(line.split("=", 1) for line in receipt.read_text().splitlines())
    revision, tag = journal["revision"], journal["tag"]
    release_id = summary.get("current", "")
    if summary.get("revision") != revision or not re.fullmatch(r"[0-9a-f]{32}", release_id):
        raise ValueError(f"Verified release receipt does not match the train: {receipt}")
    git("fetch", "-q", "origin", "main")
    git("merge-base", "--is-ancestor", revision, "FETCH_HEAD")
    tag_ref = f"refs/tags/{tag}"
    if tag not in remote_tags():
        if not git("tag", "--list", tag):
            git("tag", "-a", tag, revision, "-m", f"lava89 {tag}")
        if git("rev-parse", f"{tag_ref}^{{}}") != revision:
            raise ValueError(f"Local installer tag {tag} points elsewhere.")
        git("push", "-q", "origin", tag_ref)
    observed = git("ls-remote", "origin", f"{tag_ref}^{{}}")
    if observed.split() != [revision, f"{tag_ref}^{{}}"]:
        raise ValueError(f"Remote installer tag {tag} does not name {revision}.")
    for entry in journal["entries"]:
        notice(queue, entry, "fyi", f"Shipped {entry['branch']} ({entry['revision']}) in "
                                   f"lava89 release {release_id}, installer tag {tag}.")
    (queue / "publishing.json").unlink()
    return f"SHIPPED {revision} release={release_id} tag={tag} evidence={receipt.parent}"
