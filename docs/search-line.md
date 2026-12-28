# The search line

## Purpose

What can be typed in Search and what each piece asks for. The look is in [design.md](design.md#lists).

## Grammar

`word` `"a phrase"` `key:value` `key:"two words"` `key:a,b`, and `-` before any of them leaves it out. Keys ignore case,
full-width signs work, and `#cat` is `tag:cat`. All pieces must match and a comma means any of its values. `from`, `is`
and `lang` written twice also mean any, since a note has one of each.

| Key | Values |
|---|---|
| `from:` `to:` | a name, npub, NIP-05 name or `me`; `from:` also takes `follows` |
| `tag:` | a hashtag |
| `is:` | `post` `reply` `repost` `article` |
| `has:` | `image` `video` `media` `link` |
| `lang:` | a language code such as `ja` |
| `since:` `until:` | `2026-12-28`, `2026-12`, `2026`, `7d`, `24h` |

Relays cannot leave anything out, so the engine checks every row against the whole line. An unknown key is searched as
text and a wrong value is left out of the search; the view says so. A name nobody has gives no notes. The wire fields are in
[engine-proposals/2026-12-28-search-terms.md](engine-proposals/2026-12-28-search-terms.md).
