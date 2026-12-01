"""Local FIFO, owner notices, and recoverable native tag publication."""

import contextlib
import fcntl
import json
import os
from pathlib import Path
import re
import subprocess
import time
import uuid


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
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*", owner):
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


def send_notices(queue):
    errors = []
    for path in sorted(queue.glob("notice-*.json")):
        item = read_json(path)
        entry = item["entry"]
        entry_id = entry["id"]
        result = command("crew", "send", "--id", f"lkjstr-train-{entry_id}", "--kind", item["kind"],
                         entry["owner"], item["message"])
        if result.returncode:
            errors.append(entry["owner"])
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
            git("tag", "-a", tag, revision, "-m", f"lkjstr {tag}")
        if git("rev-parse", f"{tag_ref}^{{}}") != revision:
            raise ValueError(f"Local installer tag {tag} points elsewhere.")
        git("push", "-q", "origin", tag_ref)
    observed = git("ls-remote", "origin", f"{tag_ref}^{{}}")
    if observed.split() != [revision, f"{tag_ref}^{{}}"]:
        raise ValueError(f"Remote installer tag {tag} does not name {revision}.")
    for entry in journal["entries"]:
        notice(queue, entry, "fyi", f"Shipped {entry['branch']} ({entry['revision']}) in "
                                   f"lkjstr release {release_id}, installer tag {tag}.")
    (queue / "publishing.json").unlink()
    return f"SHIPPED {revision} release={release_id} tag={tag} evidence={receipt.parent}"
