# Public profile details

## Purpose

- Protocol 29: additive profile show values relays, zaps, zaps-sent and napplets.
- ProfileDetailRow relay: normalized public NIP-65 URL with read/write flags.
- ProfileDetailRow zap: provider-authorized canonical NIP-57 receipt, amount, timestamp, public counterparty and optional visible public target snippet.
- ProfileDetailRow napplet: verified manifest from authorship or public NIP-51 bookmark tags (10003/30003).
- Existing zapEvidence also reports unresolved claims in the selected profile zap view.
- Public snapshots deliberately exclude detail rows; they are rebuilt from retained verified events.

Profile reads cap candidate rows at 200, cached sent receipt candidates at 1000, and public bookmark pointers at 64
across the latest bookmark list and 16 bookmark sets. Sent discovery uses the optional P tag; only the independently
validated public signed request attributes the sender. Encrypted bookmark bodies and local saved napplets are never
inspected.
