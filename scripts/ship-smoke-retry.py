"""Check the completed smoke scenario receipts before classifying a candidate."""

import json
from pathlib import Path
import re
import sys


def read(path):
    scenarios = json.loads(Path(path).read_text())
    if not isinstance(scenarios, dict) or not scenarios:
        raise ValueError("empty scenario receipt")
    for name, result in scenarios.items():
        if not re.fullmatch(r"[a-z][a-z0-9-]*", name):
            raise ValueError("invalid scenario name")
        if result["status"] not in ("ok", "failed") or type(result["ran"]) is not bool:
            raise ValueError(f"invalid scenario status: {name}")
        checks = result["checks"]
        if not isinstance(checks, list) or not all(isinstance(check, str) for check in checks):
            raise ValueError(f"invalid scenario checks: {name}")
    return scenarios


def failed(scenarios):
    return [name for name, row in scenarios.items() if row["status"] == "failed"]


def main(first, *retry):
    initial = read(first)
    if any(not row["ran"] for row in initial.values()) or not failed(initial):
        raise ValueError("initial smoke did not report a completed failing scenario")
    if not retry:
        return failed(initial)
    repeated = read(retry[0])
    if initial.keys() != repeated.keys():
        raise ValueError("retry receipt lists different scenarios")
    for name, row in initial.items():
        result = repeated[name]
        if row["status"] == "failed":
            if not result["ran"]:
                raise ValueError(f"retry skipped {name}")
        elif result != {**row, "ran": False}:
            raise ValueError(f"retry changed or reran the passing scenario {name}")
    return failed(repeated)


try:
    print(", ".join(main(*sys.argv[1:])))
except (OSError, ValueError, KeyError, TypeError) as error:
    sys.exit(f"Cannot classify smoke: {error}")
