# Articles in the engine

## Purpose

How `crates/lava89-core` reads, projects and writes NIP-23 articles. The interface side is in
[articles.md](articles.md); the wire shapes are `Article`, `ArticleBlock` and `Draft.longForm` in
`web/src/engine/protocol.ts`, listed in [engine-proposals.md](engine-proposals.md).

## Markdown parser

`crate::article::parse` turns Markdown into typed blocks. No external parser is used.

- Blocks: ATX and Setext headings, paragraphs, nested quotes (lazy lines continue a quote's paragraph),
  bullet and ordered lists nested by indentation with `[ ]`/`[x]` task marks, fenced code (backticks or
  tildes, `lang` is the first info word of `[A-Za-z0-9_+-.#]`, at most 32 characters), indented code outside
  lists, thematic breaks, GFM pipe tables with an alignment row, and media lines.
- A media line is a line holding only `![alt](http or https url)` (always an image) or only a bare picture,
  video or audio address (the note media rules). It splits a paragraph.
- Soft line breaks become a space, except between two CJK or fullwidth characters. Two trailing spaces, a
  trailing backslash or `<br>` make a hard break (`"\n"`).
- Inline: `*`/`_` emphasis (mark 1), doubled strong (2), both (3), `~~strike~~`, code spans (no parsing
  inside), links with optional titles, `<scheme:...>` autolinks, images, backslash escapes of ASCII
  punctuation, and the entities `&amp; &lt; &gt; &quot; &nbsp;` plus numeric references.
- Plain text runs go through the note tokenizer (`crate::content::segments`): bare links, hashtags,
  `nostr:` mentions and quotes, and custom emoji from the event's `emoji` tags. `nostr:naddr1` becomes a
  `ref` segment too. A bare reference's text is its first 12 and last 4 characters.

## Safety

- Raw HTML is never interpreted. It stays literal text and the interface draws it as text.
- Links keep only http, https, mailto and nostr: destinations. Any other destination (javascript:, data:,
  relative paths) leaves the label as plain text. Inline images become a link to the picture, http(s) only.
- A `nostr:` npub or nprofile link is a mention; note, nevent and naddr links are `ref` segments with the
  label as text. Mention names come from the store, or the npub when no profile is known.

## Bounds

- Input: the first 65536 bytes, cut on a character boundary (`article::MAX_BYTES`).
- At most 3000 blocks; nested blocks and table rows count. Quote and list nesting stops at depth 4, deeper
  markers stay text. Tables keep at most 16 columns.
- Linear work: code spans and brackets are paired in pre-passes, emphasis uses the delimiter stack with
  per-character floors, and destination and autolink lookahead spends one fuel budget per paragraph
  (8 per character). Exhausted fuel leaves the rest of the brackets literal.
- Native tests cover 60 KB adversarial inputs (`*[`, `[](`, nested brackets, backticks) under a time bound.

## Character count

`chars` counts visible body Unicode scalars, excluding whitespace, Markdown delimiters and link/media destinations.
Code counts at full weight; custom emoji count as one.

## Rows

- Kind 30023 rows, and kind 30024 rows whose author is the current account, carry `article`. Their
  `segments` are empty; `media` and `quotes` are unchanged. Covered rows carry no article.
- `address` is the naddr of (author, kind, `d`) with up to three observed relay hints.
- `title` is `''` without a title tag; `image` only for http(s); `publishedAt` is `published_at` in
  milliseconds; `topics` are `t` tags as written, without repeats, at most 12.
- `source` (the Markdown as written) is only on the reader's own rows; `draft: true` marks kind 30024.
- `relayed: true`, also only on the reader's own rows, says a relay served this event. The device stores a signed
  article before any relay answers, so its presence alone proves nothing.
- The store keeps one revision per address, so feeds and profiles show the newest revision.

## Feeds and drafts

- Kind 30023 is in the Home, relay and profile Posts feeds and shares their request envelope.
- Kind 30024 is in no feed. Queries reject another author's 30024, and the profile Articles view asks for
  30024 only when the profile is the reader's own.

## Publishing

`Draft.longForm` writes NIP-23 tags: `d` (non-empty, at most 200 characters), `title` and `summary` when
non-empty, `image` (http or https, otherwise `unsupported`), `published_at` in seconds (the given
`publishedAt`, else the signing time; never on drafts) and one `t` per topic (trimmed, leading `#` removed,
repeats ignoring ASCII case dropped, at most 12). `draft: true` signs kind 30024. Uploaded media add `imeta`
tags but no address in the text, since the editor writes Markdown images itself.

## Preview

`article.preview {req,markdown}` runs the same parse and answers the asking client once with
`{req,blocks,chars}`. The Worker answers it before account and startup queues.
