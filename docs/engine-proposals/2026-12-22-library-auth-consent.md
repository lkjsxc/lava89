# Library AUTH consent

## Purpose

Distinguish refusal from signer failure and cancel obsolete calls in the
standalone library. The app and publication signer contracts are unchanged.

- `auth.signEvent(event, options?)` receives an AbortSignal in `options.signal` and may resolve to `null` to decline.
- `{ t: 'auth-declined', relay, token }` settles the matching call and remembers a refusal only while the job is current.
- `{ t: 'auth-cancel', relay, token }` aborts the matching signal. A canceled call still sends `auth-reply` without an event on settlement.
- `relay.result.cause` adds `auth-declined` for closed reads on a refused relay.

See [relay authentication](../relay-auth.md) for client lifetime and bounds.
