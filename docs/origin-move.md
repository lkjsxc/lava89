# Origin move

## Purpose

The canonical service is https://lava89.lkjsxc.com. The old origin is
https://lkjstr.lkjsxc.com. Storage remains scoped to each origin; a server
redirect alone cannot move it.

On the old origin the edge serves move.html for HTML navigation (including
deep paths), without changing the URL, except the explicit recovery URL
`/?lava89-backup=1`. Assets remain available. The updated service worker
does the same for installed copies. The canonical origin serves move.html
as the handshake receiver and continues to serve the regular app otherwise.
Preview and push belong to the canonical origin. The Blossom host is unchanged.

The old page copies only allowlisted local UI records, including layouts,
tab state, settings, saved napplet manifests and public drafts. The receiver
requires the exact old origin and opening window, and the sender requires
the exact new origin and opened window; a fresh random nonce joins each
exchange. The receiver verifies the complete write set before acknowledging.
Different destination data is a conflict, not an overwrite. Source records
remain intact even on success. A missing or uncheckable account database
does not cause silent account export. Values containing recognized signing
or wallet connection strings are excluded, and the source explicitly asks
for confirmation when account, wallet, private draft or delivery state exists.
Existing secret keys, remote signer connections, wallet strings, private
draft archives, event caches, pending network deliveries and push device
credentials do not cross this boundary. Reconnect and re-enroll on the new
origin. The old workspace remains available at the explicit recovery URL,
including the existing account backup action. The move marker is written
only after destination verification and any necessary user confirmation;
later visits go directly to the same path at the canonical origin.

A browser can block popups or deny storage. Retry after allowing the popup;
on conflict use the old recovery workspace. No cross-origin data is erased.
Native update identities and internal storage keys deliberately retain their
old names. The release archive includes both origins' assets; the edge
switch is a separate coordinated step.

Run `pnpm --dir web build` then `node web/scripts/smoke-move.mjs` to test
two exact HTTPS origins without public network access. It covers empty,
seeded, conflicting and repeated moves using a synthetic account record.
