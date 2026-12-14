#!/usr/bin/python3 -I
"""One local functional gate per checkout and Cargo target, up to three per host."""

import contextlib
import fcntl
import hashlib
import json
import os
from pathlib import Path
import runpy
import signal
import subprocess
import sys
import tempfile
import time


# Crew reserves the same capacity for direct scripts/lava89-gate.py jobs.
# Kernel leases also cover the pinned train and manual invocations.
LANES = 3
INSTALL = (("pnpm", "install", "--frozen-lockfile"), ("pnpm", "--dir", "web", "install", "--frozen-lockfile"))
SHIP_TEST = ("node", "--test", "scripts/ship.test.mjs")
WEB = ("pnpm", "--dir", "web", "check")
# verify already includes repo, fmt, both Clippy targets, test and the real build.
VERIFY = ("pnpm", "verify:quiet")
GATES = {
    "ship-test": (SHIP_TEST,),
    "web": (*INSTALL, WEB),
    "mock": (*INSTALL, WEB, ("pnpm", "--dir", "web", "smoke:mock")),
    "verify": (*INSTALL, VERIFY),
    "full": (*INSTALL, VERIFY, WEB, ("pnpm", "--dir", "web", "smoke")),
}


def take(stack, path, directory=False):
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC
    fd = os.open(path, flags | (os.O_DIRECTORY if directory else os.O_CREAT), 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BaseException:
        os.close(fd)
        raise
    stack.callback(os.close, fd)


@contextlib.contextmanager
def lease(state, work, target, deadline, publish=False):
    """Retry the whole set. Never occupy a lane waiting for a different resource."""
    state.mkdir(parents=True, exist_ok=True)
    work = work.resolve(strict=True)
    if target:
        target = target.resolve()
        target.mkdir(parents=True, exist_ok=True)
        if target.samefile(work):
            raise ValueError("Cargo target must be separate from the checkout")
    while True:
        with contextlib.ExitStack() as stack:
            try:
                take(stack, work, directory=True)
                if target:
                    take(stack, target, directory=True)
                if publish:
                    take(stack, state / "lkjstr-ship.lock")
                for slot in range(LANES):
                    try:
                        take(stack, state / f"lava89-functional-{slot}.lock")
                        break
                    except BlockingIOError:
                        continue
                else:
                    raise BlockingIOError
            except BlockingIOError:
                pass
            else:
                yield slot
                return
        left = deadline - time.monotonic()
        if left <= 0:
            raise TimeoutError("lava89 gate capacity, checkout, target or publication is busy")
        time.sleep(min(0.25, left))


@contextlib.contextmanager
def isolated(target):
    # Chromium appends profile and socket names to TMPDIR; long checkout names
    # cannot safely be used as the prefix for its Unix-domain sockets.
    with tempfile.TemporaryDirectory(prefix="l89-", dir="/tmp") as scratch:
        values = dict(TMPDIR=scratch, TMP=scratch, TEMP=scratch, LAVA89_ENGINE_TMPDIR=scratch,
                      XDG_CONFIG_HOME=scratch + "/config", XDG_CACHE_HOME=scratch + "/cache",
                      XDG_DATA_HOME=scratch + "/data", XDG_RUNTIME_DIR=scratch + "/run",
                      CARGO_TARGET_DIR=str(target), CARGO_BUILD_BUILD_DIR=str(target),
                      CARGO_BUILD_JOBS="4", RUST_TEST_THREADS="4", CARGO_INCREMENTAL="0",
                      CARGO_PROFILE_DEV_DEBUG="0", CARGO_PROFILE_TEST_DEBUG="0")
        # Keep shared downloads available while all package outputs stay local.
        values["PNPM_HOME"] = os.environ.get("PNPM_HOME") or str(Path.home() / ".local/share/pnpm")
        cache = Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache")
        values["PLAYWRIGHT_BROWSERS_PATH"] = os.environ.get("PLAYWRIGHT_BROWSERS_PATH") or str(cache / "ms-playwright")
        values["CARGO_HOME"] = os.environ.get("CARGO_HOME") or str(Path.home() / ".cargo")
        values["LKJSTR_WASM_BINDGEN"] = os.environ.get("LKJSTR_WASM_BINDGEN") or str(
            Path.home() / ".cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen")
        for key in ("XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_RUNTIME_DIR"):
            Path(values[key]).mkdir(mode=0o700)
        overrides = ("LKJSTR_MOCK_DIST", "LKJSTR_MOCK_STEPS", "LKJSTR_SMOKE_RETRY",
                     "LKJSTR_SMOKE_DIST", "LKJSTR_SMOKE_OUTPUT", "LAVA89_ENGINE_LIBRARY",
                     "LAVA89_ENGINE_HARNESS", "LAVA89_FOLLOWING_SHARDS")
        saved = {name: os.environ.get(name) for name in (*values, *overrides)}
        for name in overrides:
            os.environ.pop(name, None)
        os.environ.update(values)
        try:
            yield scratch
        finally:
            for name, old in saved.items():
                if old is None:
                    os.environ.pop(name, None)
                else:
                    os.environ[name] = old


def pinned():
    def git(*args):
        return subprocess.check_output(("git", *args), text=True).strip()
    if git("status", "--porcelain"):
        raise ValueError("Commit the gate inputs before verification")
    return {"revision": git("rev-parse", "HEAD"), "tree": git("rev-parse", "HEAD^{tree}")}


def run(command):
    # The train supervisor also drains detached browser descendants on cancellation.
    settle = runpy.run_path(str(Path(__file__).with_name("ship-smoke.py")))["settle"]
    status = settle(command, deadline=None, grace=2)
    if status:
        raise subprocess.CalledProcessError(status, command)


def main(args):
    root = Path(__file__).resolve().parents[1]
    os.chdir(root)
    if args == ["--plan"]:
        print(json.dumps({"lanes": LANES, "gates": GATES, "train": "scripts/ship.sh",
                          "separate": ["measurements", "public relay probes"]}, indent=2))
        return
    if len(args) >= 3 and args[0] == "--target":
        warm = (root / args[1]).resolve()
        if not (warm / "debug").is_dir():
            raise ValueError("Select an existing warm Cargo target")
        os.environ["CARGO_TARGET_DIR"] = str(warm)
        args = args[2:]
    if args and args[0] == "train":
        # The pinned controller acquires exactly one lease per admission/candidate.
        os.execv("scripts/ship.sh", ["scripts/ship.sh", *args[1:]])
    if len(args) != 1 or args[0] not in GATES:
        raise ValueError("Usage: scripts/lava89-gate.py [--target DIR] verify|web|mock|full|ship-test|train [ship arguments]")
    mode = args[0]
    state = Path.home() / ".local/state"
    target = (root / (os.environ.get("CARGO_TARGET_DIR") or "target")).resolve()
    builds = mode in ("verify", "full")
    if builds and not (target / "debug").is_dir():
        raise ValueError("Select an existing warm Cargo target for Rust gates")
    requested = time.monotonic()
    with lease(state, root, target if builds else None, time.monotonic() + 7200) as slot:
        wait = time.monotonic() - requested
        source = pinned()
        tmp = root / "tmp"
        tmp.mkdir(exist_ok=True)
        evidence = Path(tempfile.mkdtemp(prefix="gate-", dir=tmp))
        with isolated(target) as scratch:
            receipt = dict(**source, lane=slot, worktree=str(root), target=str(target),
                           scratch=scratch, mode=mode, commands=GATES[mode], lock_seconds=wait,
                           started=time.time(), passed=False, steps=[])
            print(f"lava89 lane {slot} evidence={evidence}", flush=True)
            try:
                for command in GATES[mode]:
                    started = time.monotonic()
                    step = {"argv": command, "started": time.time(), "passed": False}
                    receipt["steps"].append(step)
                    try:
                        run(command)
                        step["passed"] = True
                    finally:
                        step["seconds"] = time.monotonic() - started
                if pinned() != source:
                    raise ValueError("Gate source changed during verification")
                if builds:
                    wasm = target / "wasm32-unknown-unknown/release/lava89_engine.wasm"
                    with wasm.open("rb") as stream:
                        receipt["wasm_sha256"] = hashlib.file_digest(stream, "sha256").hexdigest()
                receipt["passed"] = True
            finally:
                receipt["finished"] = time.time()
                (evidence / "gate.json").write_text(json.dumps(receipt, indent=2) + "\n")


if __name__ == "__main__":
    def cancel(signum, frame):
        raise InterruptedError("Gate cancelled")

    signal.signal(signal.SIGTERM, cancel)
    try:
        main(sys.argv[1:])
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
