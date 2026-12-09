"""Validate mock receipts and compare exactly the failed facts on the shipping base."""

import collections
import hashlib
import json
from pathlib import Path
import re
import sys


REPORT = "smoke-mock-report.json"


def read(directory):
    report = json.loads((directory / REPORT).read_text())
    status = int((directory / "status").read_text())
    steps = report["steps"]
    if not isinstance(steps, dict) or not steps:
        raise ValueError("no mock steps")
    checks = failures = 0
    for name, row in steps.items():
        if not re.fullmatch(r"[a-z][a-z0-9-]*", name):
            raise ValueError("invalid mock step name")
        facts, errors, exception = row["facts"], row["errors"], row["exception"]
        if not isinstance(facts, list) or not all(
            isinstance(fact, list) and len(fact) == 2 and isinstance(fact[0], str)
            and fact[0].strip() and type(fact[1]) is bool for fact in facts
        ):
            raise ValueError(f"invalid mock facts: {name}")
        if not isinstance(errors, list) or not all(isinstance(err, str) and err.strip() for err in errors):
            raise ValueError(f"invalid mock errors: {name}")
        if exception is not None and (not isinstance(exception, str) or not exception.strip()):
            raise ValueError(f"invalid mock exception: {name}")
        if not facts and not errors and exception is None:
            raise ValueError(f"empty mock step: {name}")
        checks += len(facts)
        failures += sum(not ok for _, ok in facts) + len(errors) + int(exception is not None)
    if (type(report["checks"]) is not int or type(report["failures"]) is not int
            or (checks, failures) != (report["checks"], report["failures"])
            or status != int(failures > 0)
            or (failures and not isinstance(report.get("firstFailure"), str))):
        raise ValueError("mock status disagrees with its receipt")
    return steps


def identities(row):
    # A name can occur more than once in a dependent step. Match its occurrence,
    # not its position among unrelated assertions.
    seen = collections.Counter()
    for kind, values in (
        ("fact", row["facts"]),
        ("error", [(err, False) for err in row["errors"]]),
        ("exception", [(row["exception"], False)] if row["exception"] else []),
    ):
        for name, ok in values:
            seen[kind, name] += 1
            yield (kind, name, seen[kind, name]), ok


def failed(steps):
    return {name: [identity for identity, ok in identities(row) if not ok]
            for name, row in steps.items() if any(not ok for _, ok in identities(row))}


def compare(head, base, revision, base_revision):
    candidate = read(head)
    replay = read(base)
    red = failed(candidate)
    if not red or red.keys() != replay.keys():
        raise ValueError("base replay must run exactly the failing mock steps")
    results = []
    for step, identities_ in red.items():
        row = replay[step]
        observed = dict(identities(row))
        for identity in identities_:
            kind, name, occurrence = identity
            if identity in observed:
                verdict = "regression" if observed[identity] else "base failure"
            elif kind != "fact" and row["exception"] is None:
                verdict = "regression"
            else:
                # An earlier throw or an absent fact does not prove the base passed.
                verdict = "unresolved"
            results.append(dict(step=step, kind=kind, name=name, occurrence=occurrence, verdict=verdict,
                                key=hashlib.sha256(json.dumps([base_revision, step, *identity]).encode()).hexdigest(),
                                head=str(head / REPORT), base=str(base / REPORT)))
    return dict(revision=revision, base_revision=base_revision, failures=results)


def rerun_plan(head, verdict_path, output):
    # One rerun on the candidate's own build, only for steps the base passed.
    verdict = json.loads(Path(verdict_path).read_text())
    steps = read(head)
    names = {row["step"] for row in verdict["failures"] if row["verdict"] == "regression"}
    if not names:
        raise ValueError("no regression to rerun")
    Path(output).write_text(json.dumps(dict(steps={name: steps[name] for name in sorted(names)})) + "\n")
    return ", ".join(sorted(names))


def settle(rerun, verdict_path):
    # A step that passes cleanly on its single rerun was a flake. Any red,
    # error, throw or missing step on the rerun keeps the regression.
    verdict_file = Path(verdict_path)
    verdict = json.loads(verdict_file.read_text())
    steps = read(rerun)
    remaining = []
    for row in verdict["failures"]:
        if row["verdict"] != "regression":
            continue
        again = steps.get(row["step"])
        if again is not None and all(ok for _, ok in identities(again)) and again["facts"]:
            row["verdict"] = "flake"
            row["rerun"] = str(rerun / REPORT)
            print(f"flake: {row['step']}: {row['name']} passed on its one rerun "
                  f"(head: {row['head']}; rerun: {row['rerun']})", file=sys.stderr)
        else:
            remaining.append(f"{row['step']}: {row['name']}")
    verdict_file.write_text(json.dumps(verdict, indent=2) + "\n")
    return ", ".join(remaining)


def main(args):
    if args[0] == "--rerun-plan":
        return rerun_plan(Path(args[1]), args[2], args[3])
    if args[0] == "--settle":
        return settle(Path(args[1]), args[2])
    head = Path(args[0])
    if len(args) == 1:
        return ", ".join(f"{step}: {identity[1]}"
                         for step, rows in failed(read(head)).items() for identity in rows)
    base, revision, base_revision, output = args[1:]
    verdict = compare(head, Path(base), revision, base_revision)
    Path(output).write_text(json.dumps(verdict, indent=2) + "\n")
    for row in verdict["failures"]:
        print(f"{row['verdict']}: {row['step']}: {row['name']} "
              f"(head: {row['head']}; base: {row['base']})", file=sys.stderr)
    regressions = [f"{row['step']}: {row['name']}" for row in verdict["failures"] if row["verdict"] == "regression"]
    unresolved = [row for row in verdict["failures"] if row["verdict"] == "unresolved"]
    if regressions:
        return ", ".join(regressions)
    if unresolved:
        raise ValueError("base replay did not reach every failing fact")
    return ""


if __name__ == "__main__":
    try:
        print(main(sys.argv[1:]))
    except (OSError, ValueError, KeyError, TypeError, IndexError) as error:
        sys.exit(f"Cannot classify mock smoke: {error}")
