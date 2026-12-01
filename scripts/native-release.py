#!/usr/bin/env python3
"""Derive and check native package versions."""

import argparse
import json
import re
import sys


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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("config", "check-newer"))
    parser.add_argument("version", metavar="vMAJOR.MINOR.PATCH")
    args = parser.parse_args()
    try:
        if args.operation == "check-newer":
            require_newer(args.version, (line.strip() for line in sys.stdin))
        else:
            print(json.dumps({
                "version": args.version[1:],
                "bundle": {"android": {"versionCode": version_code(args.version)}},
            }))
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
