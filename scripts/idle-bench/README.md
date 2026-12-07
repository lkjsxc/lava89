# Served-build idle CPU benchmark

Run from the repository root on Linux with the pinned Playwright Chromium and a display. Use the project browser and quiet locks on shared hosts. Give both builds in a comparison the same retained fixture timestamp near the run date. Each invocation creates disposable browser data and two fresh loopback relay routes.

```sh
stamp=$(date +%s)
xvfb-run -a node scripts/idle-bench/run.mjs "$dist" "$stamp" 10 560 > "$report/run.jsonl"
node scripts/idle-bench/summary.mjs "$report/run.jsonl" > "$report/run.md"
```

The third argument sets the duration in minutes for each of three idle phases. Global, Home, Notifications and Profile start on a signed-in page. One phase leaves it visible, one fully hides it behind a blank page, and one opens a second visible app page behind which the original stays hidden. A shorter initial phase measures the visible page with connected relays, EOSE replies and historical EVENT replay held until arrivals begin. After the idle phases a separate 30-second interval includes a 384-event catch-up. A final check follows the normal new-notes button if needed and requires the new note in the visible Global tile.

The local event store starts with 2,504 notes, 97 metadata records and 97 signed follow lists. Chromium restarts with the same disposable profile after the fixture commits so the measured Worker boots from IndexedDB. The fourth argument sets the width of each of 96 overlapping second-degree lists. Use widths 519 and 520 to bracket 50,000 total follow-list entries. Record what the Worker actually restores. During the main phases the relay offers one note every two seconds with 64 in place of every thirtieth offer. The trace records actual fan-out and bytes across both routes. Compare the same arrival profile, visibility, event-store count and browser revision.

The JSONL records each minute of unprofiled CPU time. Chromium process CPU comes from CDP. Per-thread CPU and OS dispatch counts come from Linux schedstat for the threads present at both interval ends. A dispatch can include a preemption. The Stats observation uses the app's existing port just outside the OS sample and can warm a direct-list lookup. During the fully hidden interval the harness samples the OS and relay only, with no Stats requests. The browser remains attached to CDP for process measurements, which can affect automatic discard eligibility. Worker phase durations are elapsed spans and can overlap. Each phase ends with a separate eight-second trace of actual browser tasks and callbacks. Its rates describe that small sample. The catch-up's trace measures the tail after the transfer. Browser process totals cover reported processes present at both ends. Use the raw per-minute rows for variability.

Visible-phase samples include cumulative Worker ingress at both boundaries.
Compare its deltas with relay-side offers and frames to confirm delivery.
Samples also retain optional counter snapshots from diagnostic Worker builds.
The setup records the harness and served asset hashes. The initial Stats sample
checks the restored event count, and visible intervals record any change of app
port generation between boundaries.
