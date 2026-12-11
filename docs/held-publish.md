# Posting from a page held open

## Purpose

Owner Post 211862: right after opening lava89 a post went out at once; after the app had been open a while it took
tens of seconds or failed. This records the cause, what changed and the check that keeps it fixed.

## Check

`sh scripts/check-held-publish.sh` (train) runs `web/scripts/check-held-publish.mjs`. It holds a production page open
with 300 followed authors writing six notes a second to six loopback relays. Home, Notifications, Global and a composer
are on screen. Posts go out at 1, 3, 5 and 10 minutes and each must reach a relay within 5 s. `HELD_AT`, `HELD_LIMIT`,
`HELD_STATS` (Worker stats per post) and `HELD_TRACE` (Chrome trace before each post) support diagnosis.

## Cause

The page reported rows seen and a feed following its head every few seconds. Each report counted as a reader's
command and engaged the Worker for five seconds, so it never fell back to background pacing. Every view then redrew
every 75 ms and read plans ran at once. Each redraw settled every row of a head-following window again, and that
window keeps up to 800 rows, so the work grew the longer the app stayed open. At 10 minutes the base Worker spent
340 s on plans, 258 s in IndexedDB and 124 s on output, and a Send waited up to 6 s in its queue before the Worker
even read it.

## Change

- Marking notifications, messages or channels seen and following a feed's head only wake the Worker.
- An unengaged page redraws once a second; a reader's command still redraws at once.
- Every plan, including the one a Send asks for, waits up to 3 s while a signed post is not yet written to a relay.
- Long windows re-settle the 60 rows around the reader on each draw and 60 more in turn. The reader's own Home notes
  and quotes still loading settle every draw.
- Prefetch and plans reuse each view's kept window; canonical filters compare without copies.

## Results

First relay OK, base (762697ceb) and head on this shared host (load 5-19), one run each:

| Run | Base | Head |
| --- | --- | --- |
| Paired, 1/3/5/10 min | 0.83 / 7.2 / 1.9 / 10.2 s | 0.41 / 0.38 / 0.41 / 1.9 s |
| 30-min hold, 3/10/30 min | 7.9 / 0.79 / 2.3 s | 0.27 / 2.3 / 1.9 s |
| Hidden tab and a 5 s network drop, 3/10 min | 0.47 / 2.4 s | 0.15 / 0.47 s |

The base misses 3 s in some runs and not others; the head stayed within it in every run here. Later paired runs at
host load 10-14 put the head at 1.7-3.7 s at 10 minutes, so the train limit is 5 s: the owner's case took 7-10 s. At 10 minutes the
head Worker spent 111 s on plans, 43 s in IndexedDB and 47 s on output. `HELD_HIDDEN=1` and `HELD_BLIP=1` add the
hidden tab and the network drop; `web/scripts/check-dead-socket-publish.mjs` (silent and dying relays) passes on the head.
