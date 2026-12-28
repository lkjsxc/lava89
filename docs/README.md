# Docs

## Purpose

Index of lava89's documentation. Start with [status.md](status.md).

## Table of Contents

- [petnames.md](petnames.md): public contact-list labels and editing.
- [status-history.md](status-history.md): earlier implementation status.

Frontend (`web/`):

- [design.md](design.md): the look and the interaction rules, as built.
- [time-rail.md](time-rail.md): cache-wide month scale, native fallbacks and verification.
- [absolute-time-window.md](absolute-time-window.md): cached absolute reads and current follow-list provenance.
- [interface-verification.md](interface-verification.md): specified keys/messages, captures and runtime gate evidence.
- [experience-bench.md](experience-bench.md): served browser reading and relay recovery benchmark.
- [frontend.md](frontend.md): structure of `web/`, the engine boundary, gates.
- [frontend-layout.md](frontend-layout.md): batched overflow measurement and retained-row layout evidence.
- [act-rows.md](act-rows.md): one-line act rows and what gives way first when they run short.
- [integration-release.md](integration-release.md): real-engine release candidate and UI gaps.
- [public-deep-links.md](public-deep-links.md) lists public Nostr paths.
- [nostr-operations.md](nostr-operations.md): announcements, relay feedback; [nostr-account.md](nostr-account.md): profile, follow and notice edits.
- [origin-move.md](origin-move.md): moving to the canonical origin without transferring signing keys.
- [hosting-needs.md](hosting-needs.md): what the static host must serve.
- [blossom-host.md](blossom-host.md) describes the isolated napplet artifact host.
- [push.md](push.md) covers device push enrollment, relay watches and host operations.
- [offline-shell.md](offline-shell.md): verified shell storage, update lifetimes and bounds.
- [native.md](native.md): desktop packages, runtime boundary and native engine plan.
- [native-profile-transfer.md](native-profile-transfer.md): native application identity and non-destructive profile transfer.
- [public-view-cache.md](public-view-cache.md): public rendering snapshots, privacy authorization and reconciliation.
- [live-feed.md](live-feed.md): arrivals at the top without a press, held reading positions, evidence and release path.
- [sound-assets.md](sound-assets.md): synthesized voices and their playback policy.
- [repost.md](repost.md): public-source repost comparison.
- [articles.md](articles.md): NIP-23 article cards, the article view, the Write tab and drafts.
- [articles-engine.md](articles-engine.md): the engine's Markdown parser, article rows, publishing and preview.

Engine (`crates/`):

- [avatars.md](avatars.md): visible-author hydration, avatar image ownership, derived storage and bounds.
- [animated-images.md](animated-images.md): device-local animation playback and limitations.
- [media-uploads.md](media-uploads.md): destinations, failure/retry, bounds and proof.
- [client-attribution.md](client-attribution.md) explains note tags, app information and opt-out.
- [channels.md](channels.md): NIP-28 sources, actions, bounds and verification.
- [activity-data.md](activity-data.md) covers activity pages, notification references and relay bounds.
- [pinned-notes.md](pinned-notes.md): public pin lists, safe edits, Profile placement and read ownership.
- [zaps.md](zaps.md): provider-authorized receipts, unpaid invoice intents, lifetime and bounds.
- [zap-flow.md](zap-flow.md): Zaps tab scopes, receipt checks and bounds; [badges.md](badges.md): NIP-58 Badges, award checks, spoofs.
- [calendar-events.md](calendar-events.md): NIP-52 events and RSVPs; [live.md](live.md): NIP-53 Live, the stale-live rule, stream chat.
- [wallet-setup.md](wallet-setup.md): native wallet trust, publication and bounded verification.
- [wallet-receive.md](wallet-receive.md): native nutzap redemption and durable recovery.
- [wallet-send.md](wallet-send.md): Lightning funding and NIP-61 sending.
- [wallet-withdraw.md](wallet-withdraw.md): Lightning withdrawal and durable melt settlement.
- [engine-zap-verification.md](engine-zap-verification.md): zap integration gates and runtime regressions.
- [protocol3.md](protocol3.md): rich filters, notifications, profile kinds and gates.
- [search-line.md](search-line.md): what can be typed in Search; [search.md](search.md): retained people, note-only windows, language arrays.
- [unavailable-reposts.md](unavailable-reposts.md): note quota, Fresh and owned target hydration evidence.
- [status.md](status.md): what works, what does not, next steps in order.
- [status-messages.md](status-messages.md): preserved 2026-11-16 keys and messages status.
- [outbox.md](outbox.md): read cursors, durable quality, focus, weights and purposes.
- [following-shards.md](following-shards.md): public timeline author subsets, relay coverage and paging.
- [cover.md](cover.md): hydration traffic, duplicate resumption, public medians and gaps.
- [engine-q1-progress.md](engine-q1-progress.md): exact sharing, finite page correctness and read-plan evidence.
- [q1-public-score-20261117.md](q1-public-score-20261117.md): Q1 matched real-relay score, witness bounds and validation.
- [engine-q1-localreads.md](engine-q1-localreads.md): bounded optional exact-ID reads before relay fallback.
- [engine-q1-frontier.md](engine-q1-frontier.md): independent logical quotas in shared finite requests.
- [engine-filter-identity.md](engine-filter-identity.md): canonical selector identity and preserved ownership.
- [engine-read-scorecard.md](engine-read-scorecard.md): deterministic device-wide wants and protocol-cost measurements.
- [read-score-baseline.md](read-score-baseline.md): unchanged-product scorecard baseline.
- [read-score.md](read-score.md): read-plan scorecard method and results.
- [orchestration.md](orchestration.md): publication routing, freshness, weights and limits.
- [orchestration-optimizer.md](orchestration-optimizer.md) covers Stage 1 scheduling and retention.
- [fetch-orchestrator.md](fetch-orchestrator.md) covers timeline coverage, weighted scheduling and release steps.
- [fetch-records.md](fetch-records.md): local per-resource fetch observations, bounds and privacy.
- [signer-orchestrator.md](signer-orchestrator.md) covers extension weights, admission and ownership.
- [thin-link.md](thin-link.md): slow-link scheduling, startup and measured bounds.
- [notification-delivery.md](notification-delivery.md): account watches, inbox policy and bounded verification latency.
- [relay-orchestration-20261119.md](relay-orchestration-20261119.md): progressive reads, cache gaps, NIP-65 and bounded prefetch.
- [architecture.md](architecture.md): crates, runtime, orchestration, storage.
- [cache-retention.md](cache-retention.md): Home parity and weighted metadata checkpoints.
- [durable-cache.md](durable-cache.md): shared durable GDSF epochs, proof recovery and bounds.
- [compact-event-store.md](compact-event-store.md): binary resident payloads, leases and memory qualification.
- [cache-bootstrap.md](cache-bootstrap.md): verified public restore, metadata checkpoints, bounds and proof.
- [answered-pages.md](answered-pages.md): restart-durable answered relay pages; reload asks only for what is new.
- [local-note-retention.md](local-note-retention.md) covers pending and recently accepted local posts.
- [cache-warm.md](cache-warm.md): post-boot paging of older receipted rows into memory, measured losses.
- [cache-repeat.md](cache-repeat.md), [cache-repeat-private.md](cache-repeat-private.md): repeated public cache reads; private authorization proof.
- [race-open.md](race-open.md): browser first-screen race evidence.
- [cache-context.md](cache-context.md): durable contributors, held-reference authority, selection policy and bounds.
- [verification.md](verification.md): gates, browser checks and their results.
- [post-recovery.md](post-recovery.md) covers draft handoff, reconnects and delivery evidence.
- [held-publish.md](held-publish.md): posting from a page held open, its cause, change and check.
- [busy-engine.md](busy-engine.md): posts and reactions while the engine Worker is busy.
- [mention-verification.md](mention-verification.md): exact signed mentions and loopback readback.
- [engine-stream-verification.md](engine-stream-verification.md): first stream gate evidence and limits.
- [long-session-resources.md](long-session-resources.md): storage callback ownership, unchanged-row work and disposed media.
- [engine-lifetime-verification.md](engine-lifetime-verification.md): ownership, queue and retained-history follow-up gates.
- [decisions.md](decisions.md): durable decisions and why.
- [engine.md](engine.md): the engine Worker and how it serves the protocol.
- [engine-package.md](engine-package.md): building the Worker assets for `web/`.
- [engine-polish.md](engine-polish.md): author hydration, count estimates and Global sample.
- [hidden-note-visibility.md](hidden-note-visibility.md): timeline selection, covered slots, reveal, and missing-row evidence.
- [engine-startup.md](engine-startup.md): real-build WASM preload regression and scoped correction.
- [engine-shipping.md](engine-shipping.md): exact-source shipping, host validation and schema-compatible rollback.
- [engine-performance.md](engine-performance.md): measurements.
- [engine-performance-open-baseline.md](engine-performance-open-baseline.md): desktop opening baseline.
- [engine-performance-open.md](engine-performance-open.md): opening-race measurement.
- [engine-performance-ninth.md](engine-performance-ninth.md): ninth hour, resources, faults and measurement limits.
- [engine-performance-ninth-coverage.md](engine-performance-ninth-coverage.md): hidden quote rows, receipt budgets and repeated acquisition.
- [engine-performance-zaps.md](engine-performance-zaps.md): bounded receipt projection and scheduling proofs.
- [engine-performance-public.md](engine-performance-public.md): public controls, attribution and limits.
- [engine-performance-third.md](engine-performance-third.md): shipped third-landing hour and faults.
- [engine-performance-sixth.md](engine-performance-sixth.md): sixth candidate hour, memory and complete fault phases.
- [engine-performance-sixth-coverage.md](engine-performance-sixth-coverage.md): exact receipts, route transitions and seven unresolved Home candidates.
- [engine-performance-evidence.md](engine-performance-evidence.md): bounded host delivery evidence and its limits.
- [engine-performance-hour.md](engine-performance-hour.md): corrected hour, memory and coverage gaps.
- [engine-verification-pressure.md](engine-verification-pressure.md): bounded acquisition and dropped-page replay.
- [engine-retained-diff.md](engine-retained-diff.md): retained-window diff cost and bounded key lookup.
- [engine-thread-order.md](engine-thread-order.md): relationship order across timestamp ties and clock skew.
- [engine-proposals.md](engine-proposals.md): protocol ledger and its history.
- [Proposal entries](engine-proposals/README.md): dated files for individual slices.
- [engine-proposals-dm.md](engine-proposals-dm.md): preserved Protocol 6 private-message additions.
- [engine-proposals-emoji.md](engine-proposals-emoji.md): emoji identity, reaction history and public list management.
- [signing-latency.md](signing-latency.md): public signing timings and Worker contention.
- [engine-proposals-history.md](engine-proposals-history.md): preserved earlier protocol additions.
- [engine-proposals-history-recent.md](engine-proposals-history-recent.md): later historical contract additions.
- [storage-inspection.md](storage-inspection.md): finite storage observations, bounds and verification limits.
- [storage-authority.md](storage-authority.md): cross-build durable storage ownership.
- [engine-device-verification.md](engine-device-verification.md): protocol-12 merged gates, production and historical proof.
- [storage-next.md](storage-next.md): separate cache-clear and settings-archive proposals.
- [parity.md](parity.md): audited client capability inventory.
- [details.md](details.md): observed frictions and fixes.
- [workspace.md](workspace.md): historical workspace design; superseded by
  design.md for `web/`.
- [design-review.md](design-review.md): review of the previous design text;
  historical.

- [Owner engine feedback](owner-feedback.md): relay discovery, tags, media, stats and continuity.

- [wishes.md](wishes.md): owner wishes, protocol 5 and verification boundaries.
- [owner-audit.md](owner-audit.md): returning profiles and owner complaint verification.
- [Private-message engine and limits](dm.md)
- [Encrypted private drafts and failed sends](dm-drafts.md)
- [Private editor coordination before locking](dm-editor-locks.md)
- [Private signer lifetime and failure bounds](dm-signers.md)
- [Private list query ownership and hydration](private-list-scope.md)
- [Specified private-message interface wiring](frontend-dm.md)
- [Encrypted local keys and session access](keys.md)
- [Account persistence](account-persistence.md) and [device budget](account-budget.md)
- [Account production verification](engine-account-verification.md): maintained command, source binding and fixture corrections.
- [Account availability verification](engine-availability-verification.md): fixed boot failure, retained client state and current evidence.
- [Engine capabilities awaiting interface specifications](interface-needs.md)
- [interface-specs.md](interface-specs.md): surfaces to build, item by item, with their state.
- [Custom tabs](interface-custom-tabs.md) covers creating, saving and publishing a feed.
- [Napplets](interface-napplets.md) describes the sandbox, workspace design and domain policy.
- [napplet-picks.md](napplet-picks.md): follow-network napplet picks for the discovery home.
- [interface-relay.md](interface-relay.md): R1, the Relay tab: one relay, its NIP-11 head and the notes it served.
- [interface-keys.md](interface-keys.md): password-protected keys: sign-in, lock, backup, protection.
- [interface-jj-escape.md](interface-jj-escape.md): opt-in native text field keyboard exit.
- [interface-dm.md](interface-dm.md): private messages: list, conversation, writing, inbox relays.
- [interface-acts.md](interface-acts.md): reactions and reposts of reactions and reposts.
- [interface-action-window.md](interface-action-window.md): cancellation before a signed action publishes.
- [interface-profile.md](interface-profile.md): editing one's own profile, with picture and banner uploads.
- [interface-emoji.md](interface-emoji.md): the emoji picker, its preview, the popover, preloading, shared codes.
- [interface-emoji-own.md](interface-emoji-own.md): own reaction history, Settings management and collecting emoji.
- [interface-view.md](interface-view.md): every kind opens: generic, list and article faces, chains, acts as posts.
- [interface-thread.md](interface-thread.md): the thread tab: focus, compact notes above, replies, reply field.
- [interface-time.md](interface-time.md): travelling by time: the wide scrubber and jumps, with no floating time.
- [interface-period.md](interface-period.md): inclusive period edges, calendar and clock picking, and the tab link format.
- [interface-moment.md](interface-moment.md): a note's time opens the author's Home at that moment.
- [interface-translate.md](interface-translate.md): Translate a note on this device; the downloadable engine next.
- [interface-signer.md](interface-signer.md): waiting on a browser extension signer: looking, approval, Cancel.
- [interface-client.md](interface-client.md): "via <client>" by a note's time, app information, the opt-out.
- [interface-hidden.md](interface-hidden.md): which notes are not shown, why, and how to show them.
- [interface-welcome.md](interface-welcome.md): WL1, a visitor's first tab; [interface-login.md](interface-login.md): LG1, Login apart from Accounts.
- [engine-acts.md](engine-acts.md): bounded act chains, ownership, profile selection and verification.
- [read-plan.md](read-plan.md): one plan for everything the tabs want, with weights made from the past.

- [relay-auth.md](relay-auth.md): scoped relay authentication and async identity races.
- [bunker-auth.md](bunker-auth.md): private signer authorization intents, ownership and original deadlines.

- [private-lists.md](private-lists.md): account-scoped private reads, cached mute policy and signer lifetimes.
- [mute-traffic.md](mute-traffic.md) covers mute visibility edits and cumulative relay traffic.
- [sync.md](sync.md) covers syncing layouts and built-in napplet shared storage through private relay records.
- [engine-private-verification.md](engine-private-verification.md): protocol-10 private integration gates, proofs and artifact boundaries.
- [engine-variants-verification.md](engine-variants-verification.md): protocol-11 combined gates, retained-repost proof and production artifacts.

- [engine-performance-dom.md](engine-performance-dom.md): bounded source DOM membership, wire/cutoff separation and evidence limits.

- [engine-history-route.md](engine-history-route.md): inclusive history route continuity and bounded verification evidence.
- [emoji-sets.md](emoji-sets.md): bounded owner-selected emoji discovery, native
  evidence and real Worker verification.
- [emoji-home-data.md](emoji-home-data.md) covers scoped catalogs and account-owned set authoring.
- [engine-live-route.md](engine-live-route.md): productive live recovery, bounded slot ownership and verification evidence.

- [Historical measurement witnesses](engine-performance-history.md): bounded selection; ninth public DOM positives and receipt limits are recorded separately.

- [Exact relay filter identity](engine-filter-identity.md): canonical logical read identity.
- [Logical page frontiers](engine-q1-frontier.md): independent quotas inside shared envelopes.
