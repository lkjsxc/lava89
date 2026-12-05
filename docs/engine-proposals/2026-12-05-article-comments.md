# Article discussions

## Purpose

Protocol 31 enables native NIP-22 comments on kind-30023 articles and replies within those
discussions. The existing thread, composer and signed outbox carry the feature.

- `Draft.commentTarget` carries `parentId` and the Worker's account-bound `contextToken`.
- `NoteRow.replyCapability` is `note`, `channel`, `comment` with a target, or `unavailable` with a reason.
- `NoteRow.commentContext` exposes separate root and parent resolution evidence and the optional exact parent revision.
- `NoteRow.thread.gap` describes an unresolved, deleted or expired exact parent while retaining its ID.

An address-rooted discussion follows the current verified article revision through a live coordinate
read. A restored thread releases its saved focus when the Worker supplies the replacement. A draft to
an article revision requires its exact ID, and a replacement requires a new confirmation. A nested reply
addresses its immediate comment and preserves its original root identity. Existing NIP-10 and
channel paths retain their event kinds. Raw Napplet kind-1111 writes are refused.

The thread planner uses separate bounded uppercase root filters and the shared exact-event lane
for missing ancestors. Root membership admits surviving branches across missing parents while
the direct-parent relation still identifies the gap. Verified deletion removes the target body
and retains the relationship evidence. Signed comments share the ordinary durable composer queue.

Existing NIP-51 event-ID thread mutes apply to the resolved article and its discussion. A bounded
in-memory map also resolves IDs of verified revisions seen before or after replacement. Its
evidence is rebuilt from events the Worker verifies after a cold startup.

Two disposable browser accounts on a loopback relay exercised signed direct and nested replies,
reload, a live revision change, draft reconfirmation, an old-revision mute, a deleted parent and a
legacy note reply. A Worker restart with a pending signed comment replayed the same event after
reconnecting and recorded the relay acknowledgment. External scopes and generalized comment
authoring remain deferred.
