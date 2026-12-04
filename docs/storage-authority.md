# Storage authority transition: fence only

## Purpose
This release changes no storage identity or schema. All main database writers
(account revision CAS, draft generation CAS, settings, wallet keys, event and
cache commits) and napplet transactions take a shared origin-wide Web Lock
named `lava89-storage-authority-v1`. It is not derived from a bundle URL.
Standalone library namespaces retain their independent locks.

While holding the lease, each transaction checks the reserved
`storage-authority-migrated-v1` record in the old main database's kv store.
Any present marker, even malformed, denies the old write. A read failure or
missing Web Locks capability also denies it. A marker emits the
`lava89-storage-reload-v1` notice; the page asks the reader to reload. On open,
a marked database fails closed rather than returning an empty account list.
A versionchange to schema 4 or later closes a cooperating old connection; an
older nonparticipating connection must block that upgrade until it closes.

Synchronous UI settings, layouts and composer drafts keep their existing
return contract: the document acquires a shared lease before any writes and
retains it until destruction (including a bfcache lifetime). The recovery
receiver takes the same lease before writing. Refused or migrated storage
disables durable UI writes. The migration must use an exclusive
nonqueued attempt; an old open document makes it defer until a later open.

A following release, not this one, can take the exclusive authority, close
the older database schema fence, copy and verify every store, and commit the
marker last. Never delete or clear old data. The pre-fence binaries cannot be
made to obey new JavaScript locks, so schema upgrade must block on their
open connections. A pre-fence page not running an engine may still write its
old UI keys; the old keys must be preserved, and this release alone cannot
prove those historical pages have stopped. No migration runs here.

`scripts/check-rename-fence.sh` builds the real Worker package and checks
independent graph URLs, queued account/napplet writes, marker rejection,
reload, the synchronous UI lease, and the blocking older schema upgrade.
