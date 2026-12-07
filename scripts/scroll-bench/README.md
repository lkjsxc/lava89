# Scroll benchmark

Run from the repository root with its locked Node dependencies, Playwright
browsers, a served real-engine distribution and a fresh receipt directory.
Use the same fixture timestamp, browser build, viewport, input set and host
for comparisons. On a shared Crew host, retry after releasing quiet if the
browser lock is busy.

```sh
crew lock lkjstr-quiet -- crew lock --wait 0 lkjstr-browser -- nice -n 19 \
  xvfb-run -a -s '-screen 0 1600x1080x24' \
  node scripts/scroll-bench/run.mjs "$dist" "$receipts" 1796598000
node scripts/scroll-bench/summarize.mjs "$receipts"
```

The final optional arguments select one browser (chromium or firefox) and one
scene (1, 3 or phone). SCROLL_PHASES accepts a comma-separated subset of idle,
warm-wheel, paging-wheel, scrollbar, time-rail and touch. The two wheel paths
respectively reverse direction within the initial window and continue toward
older rows. Inspect the retained row counts and mount events to confirm which
boundaries the input actually crossed. The native thumb is in Thread and the
time rail is in Global.

SCROLL_PROFILE=1 collects a separate attribution run. The summarizer accepts
an optional external esbuild map for the byte-identical shipped application JS.
The JSON records include animation frame timestamps, row churn, Worker traffic
and pre/post snapshots. Chromium also records a gzip trace per phase. Profiling
changes the frame cost, so compare durations collected with identical settings.
Store all receipts outside the repository.

SCROLL_WARM_ROWS prepares a deeper mounted Global window before measurement.
The setup page uses the dedicated engine so the measured page can start its
default Worker from committed storage. The harness pages until the requested
number of note elements exists or fails with a preparation receipt. Use the
same target on each build. In this mode paging starts five viewport heights
from the bottom. SCROLL_RAIL_START_ROW selects a zero-based mounted Global row
to use as the starting point before pressing the rail. Match the starting key,
mounted rows and actual pointer distance in the receipts.
SCROLL_INVALIDATION=1 enables expensive Chromium style and
compositor diagnostics. For each feed offset write, shiftFlushes gives the
next style update in the same task, before another offset write.
SCROLL_GEOMETRY=1 counts bounding-rectangle calls by element role during a
gesture. Keep these diagnostic durations separate from ordinary trace totals.
The Firefox phone scene uses loopback WebDriver BiDi with asynchronous touch
input so Gecko's pan/zoom controller receives the gesture. The harness fails
a gesture if the target scrollport shows no movement.
For Firefox attribution, run
`node scripts/scroll-bench/gecko-profile.mjs RECEIPTS/firefox-profile.json [MAP]`.
Its Awake intervals describe content-main busy periods. Styles, synchronous
reflow, GC slices and image paint report separate marker totals. Some intervals
overlap. An image paint marker measures drawing and cannot quantify decode.
