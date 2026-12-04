# Manual note retry

## Purpose

Expose the existing signed-note scheduler to the post's Retry control.

- `note.wake.key` requests an immediate retry for that retained note through the same scheduler used on reconnect.
- `note.outbox.statuses[].retryReady` indicates that a signed note is waiting between attempts and can be retried now.
