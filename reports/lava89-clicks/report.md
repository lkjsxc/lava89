# Clicks and taps during live note updates

A signed reaction changed the displayed count while a reader was pressing a note
control. The outer note remained mounted. Its heading, action row, and reaction
chips were replaced. On desktop the browser dropped the click after the
pressed control detached. The patch retains the controls and their icons and
count elements while updating their visible and accessible state. Each action
uses the latest row.

On the phone viewport the noninteractive part of an Undo toast took pointer
events over the composer's Content warning button. The captured click landed
on the toast text, including once when the composer had already received
pointerdown. The toast body now lets presses through and its action button
still receives them.

## Reproduction

The harness served the baseline `daf2d68a` and the candidate on fresh loopback
ports. Both builds used the production Worker with WASM SHA-256
`6b798d04feeb99dac426b49c6e74e21255aa9a47056d73039304726cb65ae88c`.
It signed events locally and streamed approximately three older notes per
second to hold the target row in place. The harness confirmed a reaction count
change between pointerdown and pointerup in each timed post-control trial. It recorded the hit element, target identity and
connection, pointer events, and the action's observed result. Tabs and the
time rail can succeed through pointer handling before a click. Chrome can
retarget a touch click to a successor, so a successful retarget counts as
handled. Browser state and published events stayed in the fixture.

## Missed activations

The 1440 x 900 run used a mouse. The 390 x 844 run used native Chromium touch
events. Each run exercised each control ten times. These rates describe the
forced-overlap test workload.

| Control | Desktop before | Desktop after | Phone before | Phone after |
| --- | ---: | ---: | ---: | ---: |
| Tab selection | 0/10 | 0/10 | 0/10 | 0/10 |
| Tile menu | 0/10 | 0/10 | 0/10 | 0/10 |
| Time rail | 0/10 | 0/10 | 0/10 | 0/10 |
| Post author | 10/10 | 0/10 | 0/10 | 0/10 |
| Post avatar | 0/10 | 0/10 | 0/10 | 0/10 |
| Post time | 10/10 | 0/10 | 0/10 | 0/10 |
| Reply | 10/10 | 0/10 | 0/10 | 0/10 |
| Repost menu | 10/10 | 0/10 | 0/10 | 0/10 |
| React | 10/10 | 0/10 | 0/10 | 0/10 |
| Zap | 10/10 | 0/10 | 0/10 | 0/10 |
| Bookmark (phone menu) | 10/10 | 0/10 | 0/10 | 0/10 |
| Emoji picker | 10/10 | 0/10 | 0/10 | 0/10 |
| Post options menu | 10/10 | 0/10 | 0/10 | 0/10 |
| Reaction chip | 10/10 | 0/10 | 0/10 | 0/10 |
| Menu command | 0/10 | 0/10 | 0/10 | 0/10 |
| Composer content warning | 0/10 | 0/10 | 3/10 | 0/10 |
| Composer send | 0/10 | 0/10 | 0/10 | 0/10 |
| Settings checkbox | 0/10 | 0/10 | 0/10 | 0/10 |
| **Total** | **100/180 (55.6%)** | **0/180** | **3/180 (1.7%)** | **0/180** |

All 100 desktop misses started with pointerdown on the intended control
and lost that control before pointerup. On the phone, Chromium redirected
90 clicks from detached controls to their replacements. The Undo toast
caused all three phone misses. It took two taps from the start and one
at release. The traces recorded no 100 ms main-thread task overlapping a
press. The relay delivered 127 and 91 background events during the baseline
desktop and phone runs, and 152 and 94 during the corresponding candidate runs.

The dedicated overlap run held the toast body over the composer target and
measured 10/10 misses before and 0/10 after. Undo itself worked in all ten
trials on each build.

The split-touch WebKit probe recorded pointerdown and pointerup. It failed to
synthesize clicks even on stable controls. The rates above use Chromium.
The standard smoke exercises iPhone WebKit taps and rail gestures.

## Verification

- `pnpm --dir web check`, `pnpm --dir web build` and `pnpm --dir web build:real` passed.
- The focused reaction rendering, note time and tap guard suites passed all 17 tests.
- Browser runs used local emulation and the production Worker with a loopback
  relay. The trace and reproducible harness are in the Crew evidence directory.

- `pnpm --dir web smoke` passed on the combined fix, including WebKit phone
  fields and rail, feed overlap, the toast hit-test assertion, uploads,
  offline checks, avatar cache and the lived-in rail.

## Release train

The report accompanies the branch `work/lava89-clicks-20261202`. The hand-in
receipt is recorded in the Crew evidence copy after the clean commit. The
train assigns the live release ID and installer tag after verification.
