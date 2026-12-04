# Browser experience benchmark

## Purpose

Measure reading and recovery in the served Web client with the real Rust
Worker. Run the same signed notes, relay schedules, viewport and browser
builds against two static packages to see which user-visible stages changed.

## Run

Install the locked Node dependencies and the Playwright Chromium and Firefox
binaries. Extract the production reference archive into a directory. A local
comparison package can come from `pnpm build`. From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm exec playwright-core install chromium firefox
node scripts/experience-bench.mjs \
  --baseline /path/to/extracted-release --baseline-ref BASE_COMMIT \
  --candidate /path/to/candidate/dist --candidate-ref CANDIDATE_COMMIT \
  --repeat 3 --out tmp/experience-bench
```

On a crew host, run the command under `lkjstr-browser` through `crew job run`.
Follow the project guide's shared lock ordering for timing runs.

Omit the candidate for a single-build run. The default runs each of the three
profiles once in each browser. Repeat `--browser` or `--profile` to select
particular cases. Use `--repeat 3` for medians across three matched trials.
Pass the captured current-run `fixture.stamp` to `--stamp` to repeat signed
IDs while those timestamps are still recent enough for relay requests.
The default stamp comes from the run clock and is shared by all cases.
`sh scripts/check-bench.sh` checks fixture truth, loopback relay behavior and
reporting without launching a browser.

## Relay profiles

| Profile | Schedule |
| --- | --- |
| healthy | A single relay replies with all initial notes and EOSE after 20 ms. |
| partial | Two relays each cover a different subset with one overlapping note. Replay starts after 20 and 650 ms. EOSE follows after 40 and 1100 ms. |
| reconnect | The healthy relay closes its sockets. The browser goes offline, two signed notes arrive during a 750 ms gap, and the relay makes them available for replay after reconnect. |
| stale-wake | A real tab switch hides the reader. A same-origin peer keeps the shared relay socket wanted. The relay leaves that socket open and suppresses replies. Two notes arrive during the two seconds before the reader returns. The runner checks whether the app probes or retires the stale socket on return, then verifies that both notes replay on a replacement. |
| two-tabs | A second tab opens the same Global feed from the same origin. Two notes arrive while the first tab is hidden. Both tabs should show the same ordered rows on one settled relay socket while the first tab holds its reading anchor until New is selected. |

Select the headed profiles explicitly with `--profile stale-wake --profile
two-tabs`. Run under `xvfb-run -a` with a window manager and `xdotool` on Linux. The
runner checks native visibility events and measures headed recovery from the
reader's return to visibility. The stale-wake profile models a relay that stops
responding at the Nostr message layer while keeping the WebSocket open.

A fresh profile starts each trial with a guest Global tile and loopback
relays. The reference static server serves the archive bytes and production
headers with the loopback connect policy. The run blocks service workers
and external page requests. All fixtures are read-only. The warm trial
restarts the same browser profile after observing the exact durable IDs.
Relay replay stays withheld during the warm startup measurement.

## Read the report

- `results.json` records each browser and package identity, asset hashes,
  fixture signatures and IDs, exact UI rows and their order, durable IDs,
  per-socket relay frames and application Worker port observations.
- `summary.md` reports the median of available samples per case. With two
  packages it includes candidate minus baseline. Correctness findings and
  timeouts remain visible even where another trial supplied a timing.
- Startup stops at the first visible signed fixture row. The reader then
  scrolls to a retained note. The harness records the new-arrival signal,
  clicks New when offered, and times until the newest signed note is at the
  top of the viewport. It checks the original row and offset before clicking
  with a tolerance of two CSS pixels. A Home-key fallback is recorded
  separately when the arrival signal is missing.
- Chromium reports page task time via CDP and, on Linux, CPU ticks for a
  uniquely attributed Worker thread. The raw samples include an idle interval
  and the arrival interval, which can include the reconnect delay. An absent
  counter appears as `n/a`. Startup measures durable cache restore
  with service workers and the HTTP cache disabled.

The benchmark writes observations even when a package fails a correctness
check. Add `--strict` to fail on correctness findings or missing startup and
arrival measurements. An infrastructure error always fails the command. Keep the first
baseline and raw receipts outside the source tree or in ignored `tmp/`.
