# Napplet artifacts (2026-12-01)

## Purpose

- Protocol 24 adds `napplet.artifact {req,event,bundled?,account?}` and the correlated `napplet.artifact {req,manifest,html}` or `{req,fault}` reply.
- `napplet.artifact.close {req}` cancels the request and its active HTTP stream.
- `Query.applet.filters` OR-combines up to four public NIP-01 filters in one subscription.
- `Query.applet.manifests` adds validated `AppletEventRow.manifest` metadata to raw rows.
- `NappletManifest.reference` holds a canonical NIP-19 pointer and `NappletManifest.source` holds a validated source location.
- `NappletManifest.shareReference?` holds a NIP-19 pointer with up to three observed manifest relay hints.
- `ReferenceKind` adds `napplet` for inline references and address cards. Napplet cards use the existing `AddressQuote.summary` field.
- Protocols 22 and 23 custom-feed and applet fields are in [history](../engine-proposals-history.md#custom-tab-additions-2026-11-30).
The [zap sheet ledger](../engine-proposals-history.md#zap-sheet-2026-12-01) records its quote and receipt projections.
Relay sync, NWC, attribution and repost additions are recorded in [recent history](../engine-proposals-history-recent.md).
