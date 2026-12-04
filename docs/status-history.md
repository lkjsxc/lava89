# Earlier status

## Purpose

Earlier implementation status retained for reference.

## Profile cache orchestration (2026-11-28)
Profile header-only replay can reuse a permitted sibling-kind snapshot without mixing note windows.
Deep reading keeps the header within the 64-row cap. Focused profile metadata and outbox discovery
share bounded hydration, and fresh implicit people lookups skip network work. Directed follow-list
reads use a five-minute observation TTL; cached lists without evidence refresh in the background of
the retained display. See [public view cache](public-view-cache.md).

## Follow-up lifetime fixes (2026-11-16)

Protocol 7 adds atomic private-view visibility and acknowledged upload cancellation. Attachment removal, clear and disposal cancel queued
authorization, HTTP response/body waits and processing polls. Late replies cannot settle a replacement job. Intermediate transmitted bytes remain
unavailable under fetch's redirect-rejection/body-limit guarantees; XHR would weaken them. Cancellation does not delete an accepted remote blob.

Successful lock/remove synchronously prunes decrypted private-list policy and derived rows, including hidden views, before acknowledgement. Previously
old policy survived until the next status pass. Revoked private anchors are rejected on replay; failed account transactions preserve authorized state.

Full historical predecessors now retain their ordinary route slot at an inclusive cursor, preventing false exhaustion after quality reranking.
Native and Worker route checks passed ([history route](engine-history-route.md)). Visitor Global falls back to older matching notes.

Recovering relays retain their missing span without displacing healthy live fallbacks. History waits for verification; queue loss revokes completion
and retries the unchanged span with bounded backoff. [Verification](engine-verification-pressure.md) uses speed-optimized k256 and drains ready backlog
in 4 ms timer intervals. Indexed retained-row diffs acquire and store all 5,000 loopback notes. Thread ancestors precede the focus despite timestamp
ties or clock skew. The preceding landing passed 338 real Worker checks and the [required gates](engine-lifetime-verification.md).

## Earlier verification and shipping

Earlier `541e4a1e` passed all required gates and 545 real interface checks. [interface-verification.md](interface-verification.md)
records dates, load, the 468-state matrix and K2 differences. The completed third public hour has a [scoped audit](engine-performance-third.md); the
private-list scope follow-up has separate evidence. Protocol 9 and its startup/distribution corrections passed all required gates;
[engine-zap-verification.md](engine-zap-verification.md) records the runtime and measurement evidence. Protocol-10 private-list and layout integration
passed all required gates, 452 main Worker checks and 31 private-list checks; the dated record is
[engine-private-verification.md](engine-private-verification.md). The [sixth public hour](engine-performance-sixth.md) and faults are complete: 1903
of 2000 requested notes and seven unresolved Home coverage candidates. Productive-route recovery and verification-queue guards pass native and
production Worker before/after proof and combined gates. Public availability is still unknown; see [engine-live-route.md](engine-live-route.md).
Earlier shipping and gate receipts are preserved in [measurement history](engine-performance-history.md#earlier-release-and-verification-receipts).
