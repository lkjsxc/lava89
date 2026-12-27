# Acts on acts

## Purpose

Implementation of [interface-acts.md](interface-acts.md), using existing words,
chips and profile context styling. The engine resolves references; the page
receives finished additive display models.

## Selection and ownership

- The final `e` tag is the only immediate target. An empty, malformed or missing
  final value does not fall back to an ancestor tag.
- At most four act-to-target edges are traversed, including the newest act.
  Missing links are requested by id under the visible view's ownership. Hiding
  or closing the view releases its contribution to those shared requests.
- Cycles, malformed ids and unsupported terminal kinds do not become excerpts.
  Public note kinds 1 and 42 use the existing renderer. A zap notification also
  carries one exact `zap` context link to its zapped event through the shared
  reference resolver, so an article or any other openable public event is shown
  as a reference card and a missing one settles through the shared lookup state.
  A profile zap names no event: it has no `sourceId` and no context.
- A notification's targeted act must belong to its account once the event is
  known. Ordinary-note notifications keep their existing mention semantics. An unresolved target stays provisional without an invented act chip.
  The ownership decision applies to rows, unread totals and read-watermark ties.
- Reactions, reposts and trusted zap notifications retain their newest type and
  immediate-target grouping. The displayed excerpt and navigation use the final
  note. Pending, failed and missing lookups retain distinct terminal states; missing uses the reviewed `act.note.missing` word.
- An act on an act contributes only to the immediate target's counters, reaction
  chips and own-action marks. Ancestor `e` tags are still reference indexes; they
  do not increase a terminal note's action counts or repost attribution. Undoing
  a direct reaction therefore leaves a reaction to an act intact.

## Profiles

Reactions and Reposts select one original activity event per terminal note.
Representable indirect acts take precedence over direct acts, as the specified
context must survive when the person did both. Among those acts the newest
`(created_at, id)` wins. Context, row time, ordering and held anchors use that
same representative for trusted chains. Receipt validation precedes final display
selection so an untrusted link cannot suppress a valid direct act. Date bounds
apply to the act; text and media filters apply
to the final note. The row key and thread target remain the note id.

An indirect act on a zap receipt can traverse the receipt only after the existing
provider validation accepts it. A trusted, named zap is an `ActRef` of type
`zap` ([entry](engine-proposals/2026-12-27-zap-acts.md)) whose actor is the
zapper; the zapper also counts as its owner for notifications. An unnamed or
unconfirmed receipt has no such reference: the terminal note is retained without
that context, and the act follows representable indirect acts in representative
selection, then precedes direct acts. No receipt JSON is displayed.

Home, lists and search gain no activity rows. Profile activity retains native
scrolling: the existing time index does not describe collapsed act identities.
Late actor metadata changes only the context/header, preserving note contents.

## Bounds and contract

Resolution retains at most four events. Temporary representative maps are bounded
by the retained source slice; visible hydration retains the existing window,
120-id lookup and 6000-author limits. No long-lived act graph or timer is added.
Only the next missing link of an admitted chain is requested.

Protocol 14 adds `ActRef`, `NotificationRow.target.act`, `pendingAct`,
`NoteRow.act` and `actOn`; absent fields preserve older render behavior. The
proposal is in [engine-proposals.md](engine-proposals.md). Exact-id absence is
accepted only after every candidate request ended successfully and below its
limit, with no matching unadmitted event or queued verification. Other ended
requests produce the existing error state, not a claim that the note is absent.

## Verification

Native regression files cover bounded traversal, target ownership, terminal
counter isolation, profile selection and anchors, late metadata, missing/failing
lookups and request cleanup. The loopback Worker runner is `pnpm acts:check`,
consuming the real package already built by `pnpm engine:package`. It uses fresh
ports/data and signed synthetic events, rejects publication and authentication,
and permits only the fixture's anonymously fulfilled provider metadata request.
Its report retains artifact, fixture and source hashes and cleanup evidence.

The screenshot matrix adds the five specified scenes plus failed-notification
and repost-profile checks. `web/scripts/shots-review.ts` combines the required
1440 dark and 390 light Japanese captures into JPEG sheets with a maximum
2000-pixel long edge under `/home/coder/workspace/lkjstr-review/`. Inputs and
outputs retain hashes; assembly does not count as engine validation.

## Baseline branch evidence

Against account-safe commit `07e88178`, all four quiet gates passed, as did the
full frontend check and 21 focused native act tests. Production Worker proof
`tmp/acts-worker-20261117-b/report.json` passed 32 checks with 38 local requests,
one anonymously fulfilled provider lookup, no signing or publication attempt,
and closed browser, server, sockets and temporary profile. Production WASM:
`c933f58e6a71cfd51cbaa17dea94d20f1afa0d4c3df40692dbcdf3ced4ceb2b2`.

The corrected screenshot runner captured 84 A scenes across all twelve
width/theme/language variants and 78 K/M scenes at the two required sheet
sizes. Inputs are in `tmp/acts-shots-20261117-b/`. The launcher now waits for a
visible child instead of its hidden time marker; notification scenes close the
preset tab before installing a fresh filtered subscription. Existing external
sheets from another draft were preserved. Current-main integration, full browser
gates and final sheet assembly are recorded by the subsequent verification step.

## Account-safe main integration (2026-11-17)

The act-only release branch starts from account-safe origin/main `656c1c44`;
it contains neither the unshipped Q1 cache/read experiment nor any new A1
word. Its missing-note state now uses Claude's subsequent `act.note.missing`
key. Protocol 14 is shared by Rust and TypeScript.

All four quiet gates pass with four Cargo build jobs/test threads. Frontend
check/build and all 462 unit tests pass. The stable mock browser ran 418
checks, and the real production-Worker browser ran 548 checks with zero
page errors. Dedicated fixture proof passed 14/14; the signed, local,
read-only relay/Worker proof passed 32/32, with no signer/publication attempt
or unexpected HTTP request. Its 8,336,018-byte WASM SHA-256 is
`e573aeaeb9e1ee2a7cb570f4782065e55eadd534f059651485870cba1dec249a`.
Reports are `tmp/smoke-mock-report.json`, `tmp/smoke-real/report.json`
and `tmp/acts-worker-release-20261117/report.json`.

Five specified A1/A2 scenes were recaptured in Japanese at 1440 dark and
390 light. The current `/home/coder/workspace/lkjstr-review/A1-20261117.jpg`
is 1996x1559, SHA-256
`ea13e389d7dbd18efd866e346c7fabc7a61c6f1853cfbe3caa74876fcb5761eb`.
The judged prior wording was retained as `A1-20261117-reviewed-before-word.jpg`;
the required `K1-20261117.jpg` also remains. The 12-variant original matrix
remains under the earlier ignored fixture path. A long mock smoke was rerun
against an unchanged build after the first run overlapped a real-build
replacement; the stable run passed. The first browser launch needed a short
`TMPDIR=/tmp` to avoid Chromium's Unix-socket path limit. No public-relay
benchmark or live deployment is claimed by these gates.

### Exact act targets

Each live `ActRef` carries the verified event's 64-hex `id` and
`eventKind` (6, 7 or 16), independently of the terminal note. Its
`counts.{reactions,reposts}`, `reactions` (emoji, count, mine) and
`mine.{reposted,own}` reflect locally retained verified direct acts,
not acts on the terminal note. `NotificationRow.acts` and
`NoteRow.repostedBy.acts` align with their displayed actors;
`NoteRow.repostedBy` names only the reposts that can place the row in
that view (source scope, kinds, dates, mutes), newest-first by each
actor's latest such repost (ties by event id), and each act is that
exact signed repost, so the named reposter is the one who reposted last
(native windows and projected relay, channel and mixed feeds alike);
`FollowingActivityRow.actors/acts` align newest-first, with null
for other action kinds; `ReactorRow.actors[].act` identifies the
newest event for that actor/emoji group.

Send the existing publish reaction/repost or delete-of-reaction/repost
action with the act's ID, never its enclosing note ID. Reposts of all
three act kinds use kind 16 with the target's signed JSON and k tag.
Undo only selects the requesting author's direct matching acts.
Unavailable publication targets return `not-found`; no redirect.
Older cached rows may omit the new fields; do not enable an exact-target
action until its ID is present.

Visible views retain projected act dependencies. Counts use a bounded
batched #e request (up to 120 act IDs per view, 200 events, kinds 6/7/16),
through the existing debounced read planner. Finite activity results
retain exact targets in up to eight recent pages (800 IDs/page, five
minutes, released on close); their counts reflect retained evidence.
