# Protocol 13 account availability (2026-11-17, owner authorized)

## Purpose

- `FromEngine.ready.accountError? {code:"internal"}` marks failed account loading without inventing an Accounts snapshot or exposing storage details.
- `Engine.accountState?` separates account availability from the capability handshake and retains the last account collection.
- `AccountState.phase` is loading on initial/reconnected clients, ready only after Accounts, or failed after the fixed Ready marker.
- `AccountState.error` is the fixed internal code on failure; an ordinary Ready alone does not clear that failure.
Feeds reuse `error.internal`. Accounts availability and recovery need an [interface specification](../interface-needs.md).
