# Structured search (protocol 41)

## Purpose

Keep search conditions separate from note text through relay planning and local matching.

- `Query.terms?: readonly {key, values, not}[]` on Search carries text, from, to, tag, is, has, lang, since or until.
- `SubState.searchPeople?: readonly {key, value, authors, count}[]` gives up to six authors and the total per value for the first 120 from/to values.

People include exclusions. A count of zero means unresolved.
Time values are inclusive Unix milliseconds in decimal strings.

Use the existing query fields with earlier Workers. Each term accepts any of its values.
Positive from, is and lang terms combine as alternatives. All other terms must match
independently. Negation rejects any matching alternative. A name without a match
contributes no keys. The acting account supplies me and its public follows.

Calendar dates cover whole local days, months or years. Days ago use the local
calendar and hours ago use elapsed time. Saved filters with an exact instant use
`@seconds` to preserve the instant across time zones and daylight-saving folds.

Relays receive positive words and phrases together, with applicable authors,
p and t tags, kinds and time bounds. Only the local check uses exclusions, language,
media and the distinction between posts and replies. A repost uses the wrapper's
timestamp and author, and the displayed note's content. Exclusions for author, recipient,
hashtag and kind apply to both the wrapper and the displayed note.

On 2026-12-28 at 04:31 UTC a read-only REQ/CLOSE comparison used a common
upper timestamp, kind 1 and 100 results per query. On search.nos.today the
two-word searches bitcoin lightning, nostr relay and coffee morning yielded
100, 100 and 100 notes containing both words. The respective first words alone
yielded 1, 3 and 58 such notes. relay.nostr.band returned no usable sample.
