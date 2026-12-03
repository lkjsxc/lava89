# Protocol 13 public cache additions (2026-11-17, owner authorized)

## Purpose

- `cache.policy {sub,allow}` authorizes only public projected rows for a bounded pre-Worker rendering cache.
- Private-list-derived rows and all DM/key/action messages remain ineligible.
- `cache.hold {sub,rows:[{key,id?,profiles?:[{pubkey,id}],quotes?:[{id}]}]}` announces up to 64 held rows and bounded verified-reference IDs.
- `cache.reconcile {sub,removedKeys,invalidProfileIds,removedQuoteIds}` invalidates announced public references on verified deletion. Mock arrays are empty.
- Holds are separate from engine-delivered rows and release on close or cache-policy revocation; absence, EOSE and arbitrary cache content confer no authority.
- `Counts.context?` carries a contributor lineage, canonical decimal generation, opaque token, restored flag and current flag.
- `Counts.context.selection?` binds account and committed public-mute ID/time to the token. Older, unknown or pending selection preserves held counts.
- Restored same-lineage counts can replace a held basis at higher generations or at equal generations with equal tokens.
- New lineages require explicit navigation. Only current committed count models persist.
See [public-view-cache.md](../public-view-cache.md). These cache additions remain unshipped and retain all prior protocol meanings.
