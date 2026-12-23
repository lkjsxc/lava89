# Engine package

## Purpose

Build the real Worker as static assets for the independently owned frontend.
There is no generated HTML, Trunk invocation, deployment or frontend source edit.

## Build and release

```sh
cd web
pnpm build:real
pnpm smoke:real
pnpm package
```

build:real runs scripts/engine-package.sh, then builds web/ with
--engine=../tmp/engine-dist. The Rust toolchain, wasm-bindgen 0.2.122,
Node 24 and pnpm 11 are required. The crate is lava89-engine-worker; its
generated asset basename is lava89_engine. Set LKJSTR_WASM_BINDGEN or
put the matching CLI on PATH. Caches and build output stay in ignored
worktree paths; Cargo jobs and test workers are capped at four.

The package remains usable independently with sh scripts/engine-package.sh.
It writes transport.js, shared.js, worker.js, lava89_engine.js and its WASM
module to tmp/engine-dist. The build uses `wasm-bindgen --remove-name-section`
to omit the WASM `name` section. Keep the raw Cargo module and matching
symbolized binding output in private build evidence when needed for diagnostics.
The frontend hashes the full dependency graph, rewrites every import/Worker/WASM
URL and preloads the hashed adapter in index.html. The Worker fetches the WASM.

Startup uses workerTransport from the package instead of the mock Worker.
The frontend selects saved relay settings for the cached account when present;
otherwise DEFAULT_RELAYS in web/src/engine/startup.ts is the single default.
Successful relay saves persist in frontend storage. A verified active-account
NIP-65 list replaces bootstrap read/write usage; bootstrap search usage remains.
Replaying another tab's bootstrap cannot override that learned owner list.

In web/, pnpm build and pnpm smoke build the mock. Root pnpm build builds the
real product. In web/, pnpm package packs the current
dist without rebuilding, so a real release cannot silently become a mock.
The archive is tmp/lkjstr-dist.tar.gz; validate it with the host's unmodified
release.py unpack function before handing it off. Nothing is deployed here.

The adapter handles NIP-07 public-key discovery, heartbeat and detach. Existing
client.ts continues handling event signing. SharedWorker is preferred. The
fallback uses one dedicated Worker under an exclusive Web Lock, with a
BroadcastChannel forwarding ports. When its document freezes, the leader retires its Worker and releases the lock before suspension.
Other runnable tabs can then take ownership. A resumed document rejoins the election. Worker restarts relock encrypted keys.
Followers reconnect and replay queries/windows/configuration. A visible open or a public signing action starts a local heartbeat
with a matching runtime reply. Public signing and cancel-window commands wait for that reply or a replacement port's ready message.
A port is replaced only after 5 s with no message of any kind from it, so a busy Worker is kept ([busy-engine.md](busy-engine.md)).
Already dispatched commands fail offline on reconnect, since the previous Worker may have accepted them.
A Rust panic, a WASM trap or a failed start (a cut-off WASM download) leaves the instance unusable. The Worker entry then
sends each page `engine.stopped` with the reason and closes itself, so no later page can join a Worker that never starts.
Pages log it as a console error and start a fresh engine after 100 ms.
Further stops within a minute wait 1, 4, 16, then up to 60 seconds. Worker names, locks and channels are scoped
to the hashed adapter URL so an older engine graph can coexist during a release.

A visible tab asks the relay owner to check its connections on return, network restoration or a delayed heartbeat after sleep.
Visibility changes do not renew the port reply deadline. Only a real timer gap grants one fresh response interval before replacement.
After a gap of five seconds in Worker turns, the first turn within two seconds of its predecessor also checks the relays.
This uses the existing timer even when the page receives no lifecycle signal.
Each open read relay gets at most one zero-history exact-ID probe at a time. Its answer releases the wire.
A silent wake probe on an unmeasured socket expires in 3 seconds. The shorter deadline uses a recent matching wake EOSE, or an
ordinary read EOSE on the same connection before the first wake measurement. Measured thin links retain 9 to 10 seconds. Reconnection restores live reads.
A freshly checkpointed note waits for an active short wake check before its first send on that route.
After a connection has answered a read with EOSE, outstanding reads or posts that draw no relay traffic for the same interval also trigger a probe.
Any valid relay frame clears this silence check. Settled live subscriptions do not start a timer.
The transport maintainer checks the port heartbeat, a fresh signed row and an acknowledged post separately with `sh scripts/check-lifecycle.sh`.

## Contract gate and benchmark

```sh
sh scripts/engine-check.sh
LAVA89_COLD_START=1 sh scripts/engine-check.sh
```

The gate reads the authoritative contract and mock inventory from this merged
worktree and derives reply validators from its TypeScript AST (pinned
TypeScript 5.9.3). It performs no fetch or Git operation. New untested mock
message/action kinds and invalid reply shapes fail the gate. The real WASM
Worker uses fresh IndexedDB, a loopback relay, intercepted media HTTP and an
in-process fixture signer. No public traffic is permitted.

The shared-tab check retains the preceding fixture store and records bounded socket identities
per relay URL, with phase timestamps on the same clock. A cached author can advertise a second
loopback outbox; that is a separate route. Hiding one tab must keep the original subscribed socket
without another open for that URL, even if a replacement would finish inside the 100 ms sample.
Hiding both still releases all fixture relay sockets. Harness maintainer: compare URL and lifetime
before treating an aggregate connection count as duplicate ownership.

pnpm smoke:real exercises the actual TypeScript app with production headers
and a loopback-only connect-src override. External HTTP is blocked. It covers
home/global, note/profile navigation, search, composition through NIP-07,
publication/reaction, settings reload and two app tabs sharing one engine.
Fixture account setup uses a second real adapter port; key and message cases
also exercise their specified app controls. Composition and reactions use the
app's existing controls.
The report is tmp/smoke-real/report.json.

The optional benchmark seeds 100000 physical signed compact rows. Timings are
reported, not thresholded. Reports live in tmp/engine-harness. See
engine-performance.md and status.md for measurements and unsupported variants.

## Artifact inventory

The package command prints current byte sizes. Harness exports and fixture
files are excluded from product output; the frontend copies every required
engine dependency explicitly. The release has one WASM module, three hashed
engine JavaScript modules, the hashed adapter, and the unchanged UI assets.

## Exact archive production guard (2026-11-16)

Standalone `pnpm --dir web package` now audits the retained raw tar before gzip
or output replacement. The existing Python checks still validate every archive
entry, HTML restriction and reachable dependency. Their optional metadata mode
returns at most 4096 member offsets and a graph of at most 1024 assets; Node caps
that metadata response at 4 MiB and checks every selected byte range.

The generated product has one WASM module and one reachable JavaScript loader
that directly names it. Packaging requires that unambiguous pair, regardless of
its filenames, and rejects extra WASM files. It reads both members from the exact
validated raw tar, then reuses `assertProductionEngine` to reject test-only
exports and stale harness bindings. No mutable dist file is reopened, archive
member extracted, binding executed, or WASM instance created by this audit.
Generic package-check fixtures retain their prior archive/graph semantics.

On base `274fd7e0`, the unchanged package command failed four new rejection
assertions and passed two controls at 18:49:00 UTC, load 1.58/1.78/2.23.
The corrected six cases passed at 18:52:49 in 1.216 seconds; the existing
80 package/graph cases passed in 3.921 seconds, load 0.91/1.34/1.95.
TypeScript and focused formatting checks passed. The six new cases now run in
`web/scripts/check.ts`; the prior command-level output-preservation assertion
still runs with a valid inert production fixture, and mock rejection remains.

The actual frozen harness binary `577c049a` reproduced the standalone bypass
at 18:53:48 UTC in 0.242 seconds: the original command wrote a compressed archive
and failed the new rejection assertion. The corrected command rejected those
same bytes and production `c7c7a7dd` bytes paired with stale harness bindings.
The complete immutable ce05 production archive passed and recompressed to the
identical SHA-256 `3124a583b981ab461dd63098cc9a680434f2c801412b59071d9118411f38ad51`.
These three corrected checks took 0.726 seconds at 18:53:49, load 0.94/1.27/1.88.
Only the fixture loader's asset URL was renamed; the actual WASM bytes stayed
unchanged. Every owned fixture directory was removed, including the before case.

Evidence is in `tmp/package-audit-tree/tmp/package-proof/` under the stream
worktree, with the six-case logs and `package-after.json` in its sibling tmp.
The first fixture setup attempt had a wrong scratch path and is retained as a
setup failure; its six empty directories were removed before the valid proof.
No Cargo, browser, public traffic, deployment or full combined gate ran for
this isolated packaging correction. The parent integration now passes those
gates and exact archive validation; see
[engine-variants-verification.md](engine-variants-verification.md).
