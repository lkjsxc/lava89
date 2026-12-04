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

Select headed Chromium with `--browser chromium --profile stale-wake --profile
two-tabs`. Use `xvfb-run -a` with a window manager and `xdotool` on Linux. The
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

## Scored browsing sessions

`scripts/experience-session.mjs` runs one session per invocation. Use two
immutable production packages and a recent past UTC stamp shared by both arms
of each matched trial. Point each invocation at its own receipt.

```sh
stamp=$(($(date +%s) - 2))
xvfb-run -a -s '-screen 0 1600x1000x24' sh -c '
  openbox >/dev/null 2>&1 &
  exec node scripts/experience-session.mjs "$@"
' session --build BASE_DIR --ref BASE_REF --label baseline \
  --browser chromium --stamp "$stamp" --out tmp/baseline.json
# Repeat with CANDIDATE_DIR and CANDIDATE_REF, --label candidate, and the same stamp.
node scripts/experience-session.mjs score tmp/baseline.json tmp/candidate.json
```

Run Firefox directly with `--browser firefox`. On a shared host hold quiet
and browser through the teardown of one session and release them between
sessions. Use at least three trials in each browser and pass `--trial 1`,
`--trial 2`, and `--trial 3` to the two arms of each pair. Alternate the
arm order and include every receipt in the scoring command. The development
session takes five minutes. Use `--mode full` for checkpoints at 30 and 60
minutes. Each checkpoint writes its receipt before the next action.

The declared schedule and signed fixture events are in the receipt. Global
opens two loopback read routes. Each serves partial seed coverage with one
overlapping note. One answers promptly and one delays replay and EOSE. The
guest starts cold and is reopened from committed storage with
replay withheld. The reader signs in with a synthetic signer and uses Global,
profiles, threads, documentation, a second same-origin browser tab and the
composer. Incoming events are interleaved with reading. A ten-second phase
offers two events per second when the planned reading actions leave it free.
Profile and thread actions open an identified fixture note and confirm its
row in the resulting view. The peer reader uses the visible new-note prompt
when the feed preserves its position after switching tabs.
One relay disconnects and holds two new events for replay on a replacement
socket. The headed Chromium native tab switch also exercises a stale socket.
For Firefox the default run measures same-origin delivery. A headed Firefox
run can use `--firefox-executable FILE` with a local Playwright Firefox copy
whose automation focus overrides are disabled. Run it under the same display
command and use the same binary in both arms. The harness opens Firefox's
second tab with the native shortcut and checks visibility in both documents.
The receipt hashes its engine and automation archive. The page-task counter
is Chromium-only.
The signer only signs the declared fixture post. Every write relay must
acknowledge the same valid signed event. The static server allows only the
loopback relays in its connect policy.

Each row in the table has its own score and raw median. The baseline is
100. A lower-is-better score divides the baseline median by the candidate
median and multiplies by 100. A higher-is-better score reverses the ratio.
Equal values score 100, including two zeros. Undefined ratios and missing
measurements are shown as `n/a`. Counts mark successful observations out of
attempted trials. The table has no combined score or weights. A missing,
unexpected, duplicated or out-of-order event in a checked window, a missing
durable fixture ID, and a failed action stay visible in the correctness
section. `--strict` also returns a nonzero status on those findings.

Input to paint samples trusted clicks to the second animation frame. The
anchor is the same displayed row and its offset before and after arrival.
Freshness starts when the fixture offers the notes and ends at the reader's
new-row signal. Recovery and publish retain the exact replay and OK events.
The task metric is the Chromium CDP page `TaskDuration` counter per second
over the session and during complete sustained phases. Browser CPU and RSS
come from the isolated Linux process tree. RSS is summed across sampled
processes and can count shared pages more than once. Relay payload rate counts
sent and received Nostr message bytes. The full-session receipts also show
the resource metrics for each half so duration drift can be checked against
the actual workload and retention evidence.
