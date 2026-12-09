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


def remove_entry(queue, entry):
    entry_id = entry["id"]
    ref = f"refs/lkjstr/train/{entry_id}"
    # A retry may find the ref deletion committed before the queue record was unlinked.
    if git("for-each-ref", "--format=%(refname)", ref):
        git("update-ref", "-d", ref, entry["revision"])
    (queue / f"{entry_id}.json").unlink(missing_ok=True)


def awaiting_train(queue):
    return bool(entries(queue) or any(queue.glob("notice-*.json")) or (queue / "publishing.json").exists())


class Deferred(Exception):
    pass


@contextlib.contextmanager
def controller_lock(queue, automatic):
    # Keep the snapshot, journal and shared result single-writer without holding
    # either worker-facing lock across candidates.
    with (queue / "controller.lock").open("a") as stream:
        try:
            fcntl.flock(stream, fcntl.LOCK_EX | (fcntl.LOCK_NB if automatic else 0))
        except BlockingIOError:
            raise Deferred("another train owns the controller")
        yield


@contextlib.contextmanager
def candidate_locks(state, automatic):
    state.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="lava89-lock-") as directory:
        marker = Path(directory) / "acquired"
        until = time.monotonic() + (AUTOMATIC_LOCK_WAIT if automatic else 7200)
        while (remaining := int(until - time.monotonic())) > 0:
            # Calculate the ship flock budget after quiet and browser acquisition.
            ship = ("python3", "-I", "-c",
                    "import os,sys,time; left=float(sys.argv[1])-time.monotonic(); "
                    "sys.exit(1) if left<=0 else os.execvp('flock', "
                    "['flock','-w',str(left),*sys.argv[2:]])",
                    str(until), str(state / "lkjstr-ship.lock"),
                    "/bin/bash", "-c", 'touch "$1" && cat >/dev/null', "ship-lock", str(marker))
            process = subprocess.Popen(
                ("crew", "lock", "--wait", str(remaining), "lkjstr-quiet", "--",
                 "crew", "lock", "--wait", "0", "lkjstr-browser", "--", *ship),
                stdin=subprocess.PIPE)
            try:
                while not marker.exists() and process.poll() is None:
                    time.sleep(0.05)
                if marker.exists() and process.poll() is None:
                    yield
                    return
                if process.wait() != 1:
                    raise ValueError("Could not acquire the shared lava89 locks.")
            finally:
                process.stdin.close()
                process.wait()
            # Browser is a try-lock; quiet must be released before retrying.
            time.sleep(min(5, max(0, until - time.monotonic())))
    if automatic:
        raise Deferred("a shared release lock is busy")
    raise ValueError("Timed out acquiring the shared lava89 locks.")


def owner_note(base, accepted, work):
    subjects = {}
    for entry in accepted:
        history = git("log", "--topo-order", "--reverse", "--format=%H %s", f"{base}..{entry['revision']}", cwd=work)
        for line in history.splitlines():
            revision, _, subject = line.partition(" ")
            subjects[revision] = subject.strip() or revision[:8]
    return "、".join(subjects.values())


def notice(queue, entry, kind, message):
    write_json(queue / f"notice-{entry['id']}.json", dict(entry=entry, kind=kind, message=message))


def flake_notice(queue, run, scenarios):
    write_json(queue / f"notice-flake-{run.name}.json", dict(
        kind="fyi", message=f"lava89 smoke passed on retry: {scenarios}. First failure: {run / 'smoke-1/stderr'}."))


def mock_red_notice(queue, evidence, fact):
    write_json(queue / f"notice-mock-{evidence.parent.name}-{evidence.name}.json", dict(
        kind="fyi",
        message=f"lava89 mock smoke failed in a combined candidate: {fact}. Evidence: {evidence / 'ship.log'}."))


def mock_base_notices(queue, verdict):
    # The train owner (lead) owns unassigned base failures. The durable key
    # makes repeated bisections and trains on the same base one notification.
    for row in verdict["failures"]:
        if row["verdict"] == "flake":
            message = (f"lava89 mock smoke flake admitted at {verdict['revision']}: {row['step']}: {row['name']} "
                       f"failed once, the base passed it, and it passed on its one rerun. "
                       f"Head: {row['head']}. Rerun: {row['rerun']}.")
            print(message, flush=True)
            path = queue / f"notice-flake-mock-{verdict['revision'][:12]}-{row['key'][:16]}.json"
            if not path.exists():
                write_json(path, dict(kind="fyi", message=message))
            continue
        if row["verdict"] != "base failure":
            continue
        key = row["key"]
        path = queue / f"notice-base-mock-{key}.json"
        delivered = queue / f"base-mock-delivered-{key}"
        message = (f"lava89 mock smoke base failure at {verdict['base_revision']}: "
                   f"{row['step']}: {row['name']}. Head: {row['head']}. Base: {row['base']}.")
        print(message, flush=True)
        if not path.exists() and not delivered.exists():
            write_json(path, dict(kind="fyi", message=message, delivered=str(delivered)))


def send_notice(delivery_id, kind, owner, message):
    options = ["--unless-closed"] if kind == "blocked" else []
    sent = command("crew", "send", *options, "--id", delivery_id, "--kind", kind, owner, message,
                   stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    if sent.stdout:
        print(sent.stdout, file=sys.stderr if sent.returncode else sys.stdout, end="", flush=True)
    return sent


def send_receipt(sent):
    try:
        receipt = json.loads(sent.stdout)
    except json.JSONDecodeError:
        return {}
    return receipt if isinstance(receipt, dict) else {}


def send_notices(queue):
    errors = []
    for path in sorted(queue.glob("notice-*.json")):
        item = read_json(path)
        entry = item.get("entry")
        owner = entry["owner"] if entry else "lead"
        delivery_id = "lkjstr-train-" + path.stem.removeprefix("notice-")
        result = send_notice(delivery_id, item["kind"], owner, item["message"])
        receipt = send_receipt(result)
        if (result.returncode and owner != "lead" and receipt.get("outcome") == "refused"
                and receipt.get("reason") in ("stream_closed", "recipient_closed")):
            result = send_notice(f"{delivery_id}-lead", item["kind"], "lead",
                                 f"Train notice for closed owner {owner}: {item['message']}")
            receipt = send_receipt(result)
        # A delivery can reach Crew before the train removes its local notice.
        already_delivered = (receipt.get("outcome") == "refused"
                             and receipt.get("reason") == "command_id_conflict")
        if (result.returncode and not already_delivered) or receipt.get("reason") == "awaiting_core":
            errors.append(owner)
            continue
        # The notice protects the entry from another train until delivery succeeds.
        with lock(queue / "hand-in.lock"):
            if entry:
                remove_entry(queue, entry)
            if item.get("delivered"):
                Path(item["delivered"]).touch()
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
