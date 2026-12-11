# Posts and reactions while the engine is busy

## Purpose

Owner Posts 213423 and 220452: after the app had been open a while, own posts sometimes disappeared or failed with
"You are offline", and pressed reactions went back to their earlier look with "Your reaction was not sent".

## Cause

Each post or reaction asks the engine Worker for a local heartbeat first (`engine/transport-lifecycle.js`). When the
reply took longer than 500 ms the page replaced the engine. A Worker that has been open a while can spend longer than
that in one turn while still alive. Replacing it failed every pending action as offline (`engine/transport.js`),
dropped every relay socket and lost own notes that were still being written.

## Change

A probe replaces the port only after 5 s with no message of any kind from it. Any message proves the Worker still
runs, and the heartbeat reply follows in order. A paused page still gets one more turn before it counts as silent.
A Worker that is really gone is still replaced, 5 s after the action.

A post or reaction goes at once when the port sent anything in the last 500 ms on both clocks and no probe or pause
is pending: that message proves the Worker runs as well as a probe reply would. Without this, keeping a busy Worker
made a Send queue twice behind it, once for the heartbeat and once for itself.

## Check

`scripts/engine-lifecycle-test.mjs` (in `pnpm test:harnesses`) runs the watcher with fake timers: a busy port that
keeps talking is kept, a silent port is replaced after 5 s, and a late reply after a pause is accepted. Two of its
three tests fail on the old code.

A browser probe (kept out of the repo, since the base fails only in some runs) held a production page open with a
mock relay stream, then sent 3 posts and 8 reactions at once while the relays dropped sockets for 5 s on the first own
EVENT. On the base (762697ceb) at 2 minutes every post failed offline and every reaction reverted within 3 s; at 5 minutes all
reached the relays in 13 s. With this change all 3 posts and 8 reactions reached the relays at 2 minutes (9.9 s) and
5 minutes (13.9 s), with no offline failure and no revert.

The train's held-open check (`docs/held-publish.md`) measured the cost of queueing twice. First relay OK at 10 minutes,
three alternating runs each at host load 10-14: main 3.3 / 1.7 / 2.1 s, probe-only change 3.5 / 3.1 / 3.0 s, this
change 4.3 / 2.1 / 2.4 s against main 3.7 / 2.8 / 2.1 s in the same series. The burst probe and the dead-socket check
pass on this change.

## Left as is

- A tentative note can still be removed when another engine reports the same note sent (`note_retry.rs`).
- A reaction whose relay answer arrives after its timeout is not restored.
