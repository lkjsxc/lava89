# Note handoff

## Purpose

Carry one keyed post across a change of Worker without repeating a completed signature.

- `publish.what.handoff` optionally carries the `unsigned` request and `signed` NIP-07 response until the Worker confirms its checkpoint.
- `note.outbox.statuses[].account` identifies the saved signer so a handoff cannot adopt a different account sharing the draft key.
- `note.outbox.admission` correlates the original `req`, `account` and `key` to the Worker check and its durable `id`, if present.
- `note.outbox.statuses[].committed` identifies status from a completed checkpoint.
- `note.outbox.account` scopes a status query and its entire response, including an empty answer.
- `note.discard.account` names the owner of the specific draft to cancel.
- `note.wake.account` is required for a specific key. Wakes without a key still apply to all routes.
- `note.outbox.admission.token` identifies one prepared slot in the current Worker.
- `note.authorize` binds the initiating port, request, token and absolute admission deadline before a new signature or handoff.
- `note.cancel` revokes a request still waiting on that port. A discarded draft cancels all waiting requests for its owner and key.
