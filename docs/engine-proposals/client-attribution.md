# Client attribution

## Purpose

- `NoteRow.clientAddress?` carries a valid kind-31990 coordinate next to the existing tag name in `client`.
- `Action.client.info {address}` resolves one handler on explicit request, or returns `not-found`.
- `FromEngine.result.clientInfo?` carries the verified handler name and optional HTTP(S) website.
- `EngineConfig.clientTagAccount?` scopes `clientTag` to one device account. Omit it for the device fallback.
