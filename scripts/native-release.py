#!/usr/bin/env python3
"""Derive native package versions and tag the last verified website ship."""

import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys


ROOT = Path(__file__).resolve().parent.parent
WORKFLOW = ".github/workflows/native-release.yml"
VERSION = re.compile(r"v(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,4})")


def version_code(tag):
    match = VERSION.fullmatch(tag)
    if not match:
        raise ValueError(f"Expected vMAJOR.MINOR.PATCH, got {tag!r}")
    major, minor, patch = map(int, match.groups())
    if major > 255 or minor > 255 or patch > 65535:
        raise ValueError(f"Version {tag} exceeds Windows MSI field limits")
    code = (major * 256 + minor) * 65536 + patch
    if not 0 < code <= 2_100_000_000:
        raise ValueError(f"Version {tag} exceeds Android versionCode bounds")
    return code


def require_newer(tag, previous_tags):
    code = version_code(tag)
    for previous in previous_tags:
        try:
            previous_code = version_code(previous)
        except ValueError:
            # Other tag formats are outside the native release series.
            continue
        if code <= previous_code:
            raise ValueError(f"{tag} must be newer than {previous}")


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT, text=True).strip()


def tag_live(tag):
    version_code(tag)
    state = Path(os.environ.get("LKJSTR_SHIP_STATE_DIR", Path.home() / ".local/state"))
    timestamp, revision = (state / "lkjstr-last-ship").read_text().split()
    if not (timestamp.isascii() and timestamp.isdigit() and re.fullmatch(r"[0-9a-f]{40}", revision)):
        raise ValueError("Invalid last ship receipt")
    git("fetch", "origin", "main")
    git("merge-base", "--is-ancestor", revision, "origin/main")
    if not git("ls-tree", revision, WORKFLOW):
        raise ValueError("The verified website revision predates the native release workflow")
    remote_tags = git("ls-remote", "--tags", "--refs", "origin", "refs/tags/v*")
    require_newer(tag, (line.split()[1].removeprefix("refs/tags/") for line in remote_tags.splitlines()))
    git("tag", "-a", tag, revision, "-m", f"lkjstr {tag}")
    git("push", "origin", f"refs/tags/{tag}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("tag", "config", "check-newer"))
    parser.add_argument("version", metavar="vMAJOR.MINOR.PATCH")
    args = parser.parse_args()
    try:
        if args.operation == "tag":
            tag_live(args.version)
        elif args.operation == "check-newer":
            require_newer(args.version, (line.strip() for line in sys.stdin))
        else:
            print(json.dumps({
                "version": args.version[1:],
                "bundle": {"android": {"versionCode": version_code(args.version)}},
            }))
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
