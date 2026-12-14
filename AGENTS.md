# Agent Instructions

## Purpose

Entry point for coding agents working on lava89.

## What lava89 is

A browser-only, local-first Nostr client with a tiled workspace. No
server-side accounts, relay proxy or backend. Two parts:

- **Frontend** in `web/`: TypeScript with no framework, built like ytenrich.
  It draws and nothing else. build:real packages the real Worker engine.
- **Engine** in `crates/`: Rust compiled to WebAssembly, running in a Worker.
  It owns relays, the event store, parsing, signing and publishing.

The Worker lives in crates/lava89-engine-worker. There is one interface in
web/; no root application package, Leptos UI or Trunk build remains.

## Read order

Frontend work:

1. [docs/frontend.md](docs/frontend.md): structure of `web/`, the engine
   boundary, commands.
2. [docs/design.md](docs/design.md): the look and the interaction rules.
3. [docs/hosting-needs.md](docs/hosting-needs.md) when the build output or
   its headers change.

Engine work:

1. [docs/status.md](docs/status.md): what works, what does not, next steps.
2. [docs/architecture.md](docs/architecture.md): where things live.
3. [docs/verification.md](docs/verification.md) before finishing.

## Frontend rules

- Work in `web/`. The gate is `pnpm check`, then `pnpm build` and
  `pnpm smoke`; each prints one `ok ...` line.
- The main thread never parses an event, opens a socket or touches the event
  store. Everything goes through `web/src/engine/protocol.ts`. The 2026-11-16
  owner delegation permits additive engine messages and fields. Record one line per
  addition in a new `docs/engine-proposals/YYYY-MM-DD-topic.md` per slice; keep existing contracts intact.
- When window-scoped row fields or ordering change, verify persisted snapshots.
  Test capture and replay for ordinary and scoped windows on the same query.
- Claude owns layout, CSS and visible words. Implement new surfaces only from
  written `docs/interface-specs.md` items; describe engine operations awaiting
  a surface in `docs/interface-needs.md`. This preserves the agreed division.
- Source files at most 300 lines, `create*` factories instead of classes, DOM
  through `h()`, no HTML strings.
- Every visible string is in both string tables; Japanese is written as
  Japanese.
- Judge visual changes with `pnpm shots`, and keep docs/design.md true.

## Engine rules

- Decisions belong in `crates/lava89-core` with native tests; browser effects
  belong in `crates/lava89-engine-worker`. JavaScript is limited to loading
  and transport glue; product policy stays in Rust.
- Protocol parsing and signing go through `lava89-protocol` (or `lava89-nips`
  once merged), never ad hoc in the UI.
- No fake product data and no placeholder success. Loading, empty, failed and
  unsupported states say what is actually happening.
- Never log, print or export local secret keys except through the explicit
  "Back up key" action.
- View policy owner: engine maintainer. Keep viewed public lists separate from account authority, including nested rows and saved snapshots.
- Long-lived collections document their bound; relay and timer work has an
  explicit release path (wants are dropped when a view hides or unmounts).
- Source files at most 250 lines, docs at most 200; docs are ASCII English.
- Cache owner: engine/cache maintainer. Measure committed warm-IDB reloads under
  mixed metadata pressure; row freshness alone does not prove name retention.
  Compare identical fixtures and count pending leases before claiming capacity gains.
  Membership checks must not materialize payloads; remeasure startup after storage changes.
  Profile the shipped Worker and inspect committed row overlap before adding boot shortcuts.
  Proof-floor recovery needs a bounded control lane; recheck live pins inside the final durable transaction.
- Storage lifetime owner: engine/cache maintainer. Alternative success/error callbacks share one bounded owner;
  detach both native handlers before releasing either Rust closure, including timeout and cursor paths.
- Media lifetime owner: frontend maintainer. Native request cancellation and DOM release are separate.
  Verify hidden-before-close trees with stable row identity, strong retainer paths and post-GC counters;
  finished HTTP requests or weak registries alone do not establish collection.
- Worker scheduler owner: measure settled timer turns on a quiet connected relay and verify fresh delivery after idle.
- Transport owner: distinguish loading liveness from runtime readiness. Qualify thin links with one
  measured aggregate byte budget across page, Worker and offline-shell traffic; per-target caps can multiply it.
  Verify an unanswered signer with a real read window and DOM paint before its reply.
- Keep docs and code aligned in the same change, especially docs/status.md.
- Release-word checks apply to prose, not inline identifiers or fenced code:
  exact protocol fields and report paths must remain copyable and truthful.
- Tests and browser checks use fresh ports and local data; never publish to
  public relays from tests.

## Verification

- Keep one-off probe scripts and receipts out of the repository.

Frontend checks in `web/` use `pnpm check` and `pnpm smoke` (includes builds).

From a clean checkout, `crew job run NAME --heavy -- scripts/lava89-gate.py verify`
covers all four quiet gates in one `pnpm verify:quiet`. Use `full` to add frontend
checks, `web` for web check or `ship-test` for the train regression suite.
Use separate warm Cargo targets for parallel builds and worktree-local
outputs. Keep Docker state inside the worktree. Cap both builds
and native tests (`CARGO_BUILD_JOBS=4`, `RUST_TEST_THREADS=4`).
The separate `pnpm real:hour` public-relay harness is strictly read-only, uses
fresh browser data and records date/load; never publish to public relays.
Nothing reaches main outside the [release train](docs/engine-shipping.md).
Rebase your branch on `origin/main`, commit it, run its focused check, then
hand it in from that branch with `scripts/ship.sh --hand-in -- CHECK [ARG ...]`.
Supply a check that can run from a clean checkout of the merged source.
Train admission runs `cargo fmt --all --check` and `cargo clippy --workspace --all-targets -- -D warnings` on hand-in and after each merge.
The interim Crew job checks for hand-ins every ten minutes until 03:50 JST on
2026-12-02. Re-arm it on the release host with this command.

```sh
~/.local/state/crew-m3/reports/lkjstr-ship-train/rearm-loop.sh
```

The resident `lkjstr-release-train` timer is paused during the interim. Use
`crew every --remove lkjstr-release-train` to pause future timer ticks after
Crew adds direct recurring jobs. Do not modify other services.

## Commits

Small logical commits with a body explaining why, plus `Tested:` and
`Not-tested:` lines that match what was actually run.
