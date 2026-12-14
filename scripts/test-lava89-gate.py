"""Exercise real kernel locks and the commands used by the functional gate."""

from contextlib import ExitStack
import os
from pathlib import Path
import runpy
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

gate = runpy.run_path(str(Path(__file__).with_name("lava89-gate.py")))


class GateTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        for index in range(4):
            (self.root / str(index)).mkdir()

    def lease(self, index, target=None, publish=False):
        return gate["lease"](self.root, self.root / str(index), target, time.monotonic(), publish)

    def test_three_distinct_lanes_and_one_publisher(self):
        with ExitStack() as stack:
            self.assertEqual(stack.enter_context(self.lease(0, publish=True)), 0)
            with self.assertRaises(TimeoutError):
                with self.lease(1, publish=True):
                    self.fail("second publisher acquired the ship lock")
            self.assertEqual(stack.enter_context(self.lease(1)), 1)
            self.assertEqual(stack.enter_context(self.lease(2)), 2)
            with self.assertRaises(TimeoutError):
                with self.lease(3):
                    self.fail("fourth lane granted")
        with self.lease(3, publish=True) as index:
            self.assertEqual(index, 0)

    def test_checkout_and_target_by_inode_even_with_free_lanes(self):
        target = self.root / "target"
        alias = self.root / "alias"
        alias.symlink_to(target)
        with self.lease(0, target):
            for other in [self.lease(0), self.lease(1, alias)]:
                with self.assertRaises(TimeoutError), other:
                    self.fail("shared mutable state")
        with self.lease(1, alias):
            pass

    def test_failing_child_releases_checkout_and_restores_scratch(self):
        target = self.root / "target"
        with patch.dict(os.environ, LKJSTR_SMOKE_DIST="outside"):
            with self.assertRaises(subprocess.CalledProcessError), self.lease(0, target), gate["isolated"](target) as a:
                self.assertNotIn("LKJSTR_SMOKE_DIST", os.environ)
                self.assertEqual(os.environ["CARGO_TARGET_DIR"], str(target))
                self.assertEqual(Path(a).stat().st_mode & 0o777, 0o700)
                with gate["isolated"](self.root / "other") as b:
                    self.assertNotEqual(a, b)
                    self.assertTrue(Path(os.environ["XDG_CONFIG_HOME"]).is_relative_to(b))
                self.assertEqual(os.environ["TMPDIR"], a)
                gate["run"](("false",))
            self.assertFalse(Path(a).exists())
            self.assertFalse(Path(b).exists())
            self.assertEqual(os.environ["LKJSTR_SMOKE_DIST"], "outside")
            with self.lease(0, target):
                pass

    def test_cancel_drains_detached_descendant_before_lease_release(self):
        marker = self.root / "child"
        code = """import os, signal, subprocess, sys
child = subprocess.Popen(["sleep", "30"], start_new_session=True)
with open(sys.argv[1], "w") as output:
    output.write(str(child.pid))
os.kill(os.getppid(), signal.SIGTERM)
child.wait()
"""
        def cancel(signum, frame):
            raise InterruptedError("cancelled")

        old = signal.signal(signal.SIGTERM, cancel)
        try:
            with self.lease(0):
                with self.assertRaises(InterruptedError):
                    gate["run"]((sys.executable, "-I", "-c", code, marker))
                self.assertFalse(Path("/proc", marker.read_text()).exists())
        finally:
            signal.signal(signal.SIGTERM, old)

    def test_only_one_aggregate_rust_gate(self):
        self.assertEqual(gate["GATES"]["verify"], (*gate["INSTALL"], ("pnpm", "verify:quiet")))
        self.assertEqual(gate["GATES"]["full"], (
            *gate["INSTALL"], ("pnpm", "verify:quiet"), ("pnpm", "--dir", "web", "check"), ("pnpm", "--dir", "web", "smoke")))


if __name__ == "__main__":
    unittest.main()
