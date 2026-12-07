# Scroll benchmark

Run from the repository root with its locked Node dependencies, Playwright
browsers, a served real-engine distribution and a fresh receipt directory.
Use the same fixture timestamp, browser build, viewport, input set and host
for comparisons. On a shared Crew host use its quiet and browser locks.

```sh
crew lock lkjstr-quiet -- crew lock lkjstr-browser -- nice -n 19 \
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
