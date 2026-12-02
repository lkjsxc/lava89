# Emoji home data (2026-12-02)

## Purpose

Record scoped emoji catalog limits and the account-owned set write path.

## Catalog scopes

The `emoji-sets` query accepts `scope: {type: 'recent'|'following'|'mine'}` or
`{type:'author',pubkey}`. Exact reference lookup takes precedence. Following
requests use at most 512 contacts in groups of 64 and project at most 128 newest
retained sets. Author and mine also project up to 128 sets. Following and mine
are empty when signed out. The recent scope uses the existing catalog. Creator
counts describe retained rows only.

## Owned set writes

`emoji.set` signs a validated kind-30030 set with a title, `d` identifier,
optional image and description, and up to 400 distinct NIP-30 shortcodes with
HTTPS URLs. It also signs kind-5 deletions of owned coordinates. Local
replacement times advance monotonically and the engine rejects stale signed
edits. Both operations use the existing account authorization and publication
pipeline. Web engine helpers coordinate a separate kind-10030 membership edit
after publication and expose partial delivery. Media URLs use the existing
upload action.
