# Articles

## Purpose

How lava89 reads and writes NIP-23 long-form articles (owner, 2026-11-29: read and write long texts, with real
care for the writing side). The look is summarised in [design.md](design.md#articles); this page holds the detail.
The wire shapes are `Article`, `ArticleBlock` and `Draft.longForm` in `web/src/engine/protocol.ts`.

## What the standard gives (standard)

- Kind 30023 is a published article, kind 30024 a draft. Both are addressable by author, kind and `d` tag, so a
  newer event with the same `d` replaces the older one; an naddr names the address, not one event.
- Content is Markdown. Tags: `title`, `summary`, `image`, `published_at` (first publication, seconds) and `t`.

## Where the work lives

- The engine parses the Markdown (`crates/lava89-core`), so the interface never parses an event and the preview
  is parsed by the same code as the published article (`article.preview`). It emits typed blocks: headings,
  paragraphs, quotes, lists (with task marks), code, media on their own line, rules and tables. Inline parts are
  ordinary note segments with additive `mark`, `code` and `strike` on text.
- Raw HTML is never interpreted: it reaches the interface as text and is drawn as text. Links keep only http,
  https, mailto and nostr: addresses; anything else is its label as plain text. Pictures are http(s) only.
- `nostr:npub` and `nprofile` are mentions (open the profile); `note`, `nevent` and `naddr` are references that
  open a Thread tab, the same as a reference in a note. A resolved one shows the post as a card (design.md, Embedded posts).
- The store keeps one revision per address, so lists and deep links show the newest event.
  A comment that names a previous revision and the article address follows that address after an edit.
- An article row has empty `segments`; `article.blocks` carries the body. Only the author's own rows carry
  `article.source`, the Markdown as written, for Edit.

## The card (every list)

- An article in Home, a profile (Posts, Articles, All), a hashtag or search is an ordinary note row: face, name,
  time, context line and action row. Its body is a card in the quoted-note surface (raised, hairline, 8px).
- In the card: the cover picture across the top at 2:1 (its box is there before the file loads, tinted
  `--hold`; absent without a cover), the title (600, 17px, two lines), the summary (muted, three lines; without a
  summary, the opening of the first paragraph) and a faint foot: "3,214 characters" (with "Draft" first on a draft) and up to three topics.
- The card is one press target: it opens the article in a Thread tab, right after the one being read (Shift
  splits, middle click opens behind), as a note does. A content warning covers the card the way it covers a note.
- An article without a title shows "Untitled article" in `--faint` where the title would be.

## The article view

- The Thread tab of an article draws it as a page, not a row: one column at a reading measure (at most 42em of
  the article's type, centred; 16px side room on a phone, 24px from 520px of tile).
- From the top: cover (full measure, 2:1, 8px corners), title (28px/1.3, 600; 24px under 440px of tile), summary
  as a lede (muted, 1.1em), then the byline: face, name and NIP-05 as in a note header, under it in `--faint`
  "Published 2026/11/20 | Updated 2026/11/28 | 3,214 characters" (Updated only when this event is a day or more
  newer), then topics as chips that open the hashtag.
- Body type is the note text size plus 2px (17px by default) at 1.75; Japanese keeps `line-break: strict`.
  Headings step down from 1.45em; paragraphs and lists are spaced by 0.9em. Quotes carry a 3px `--sep` rule and
  muted text. Code blocks are raised boxes with a hairline that scroll sideways inside themselves; the page never
  scrolls sideways. Tables sit in the same kind of box. Pictures fill the measure keeping their ratio, with their
  box reserved (3:2 until the size is known); a press opens that picture in a media tab as in a note.
- Links are indigo and underlined. A link opens a browser tab (noopener); references open tabs in the tile.
- Under the body: the action row and reaction chips of the note, then the thread's reply field and the replies
  as in any thread. The reader's own article offers Edit in its byline.
- The tab title is the article's title.

## The Articles home

- `articles` is a tab of its own, offered on the New tab page and found by the command field (article, write, long form,
  and the Japanese words). It is the main page for long-form. Its body is the articles of the people the reader
  follows, as the same cards every list draws, newest first, paged as the reader scrolls (the window grows by a page
  near the end, like any feed). A bar leads the page: a quiet two-part switch, Following (the default) and Yours, and
  the Write button. Yours is the reader's own published articles (one bounded subscription, the reader's own
  Articles, 60 rows); the reader's own articles never appear among the followed. The drafts kept on this device
  (title or first words, time; removing one offers Undo) sit under the bar in both parts while any exist. The chosen
  part stays with the tab. Copy: one line when nobody followed has written, "No articles yet." under Yours, the
  sign-in button when signed out; no tagline or bound is drawn.
- Write is a place inside the tab, not another tab: the button and a draft open it, the bar's first button
  ("Articles" with a back mark) returns to the home, and the tab remembers which place it was in. Edit on an own article opens
  Articles at Write with that article in it. A saved layout's old `write` tab opens at Write.
- The engine offers `{source: 'home', show: 'articles', account}` for the followed-author section. It reads
  published kind 30023 only, excluding the reader, drafts, reposts and mixed-in notifications. The latest
  retained revision of each address appears in descending event creation time; ordinary windows, patches,
  history cursors, covered mute rows and deletion handling apply. The Articles home opens it as a normal feed window
  (`web/src/views/followed-articles.ts`).
- Read budget: one author-set filter for the live head and one for an older page, each with kind 30023 and a
  limit of at most 200. The set contains at most 6000 sorted, unique keys from the reader's verified follow
  list (the same bound as outbox discovery). An unknown or empty list sends no article filter; the ordinary
  account-list discovery remains. Cached articles render before relay reads. The normal planner shares
  identical wants, batches overlapping filters, limits routes and outstanding requests, and releases hidden
  or closed windows. Ordinary visible-row hydration, deletion checks and count streams keep their existing
  separate budgets. There is no per-follow subscription or periodic article-specific fetch.

## Writing: the Write place

- One column at the same measure as the article view, so what is written looks like what will be read.
- The bar is the tab's first row and stays at the top of the tile while the text scrolls under it (the one sticky
  bar in lava89: on a phone the keyboard covers the bottom, and Publish and the formatting buttons must stay in
  reach). It holds who is posting, Write and Preview (and Both from 900px of tile), the save state, and Publish
  (Update when editing). Its horizontally scrolling formatting strip is always shown with a fine pointer and,
  on a phone, while the body has the keyboard. Heading cycles levels 2, 3 and none; bold, italic, strike, link,
  quote, bulleted, numbered and task lists, code, table, picture and rule act on the selection. The code button
  inserts a fence for a multiline selection or an empty line, otherwise inline code. A table starts with two
  columns and the caret in its first cell. Pressing a button keeps the caret and the phone keyboard up.
- Fields, in reading order: cover (a quiet dashed line "Add a cover picture" that takes an upload or an address;
  once set, the picture at 2:1 with Change and Remove), title (26px, 600; Enter goes on to the body), summary
  (optional, the card's text), the body (Markdown, the article's type, growing with its text so the tile scrolls,
  not the field) and topics (words separated by spaces or commas, shown as chips).
- The body is a native textarea over a metric-matched drawn source layer. Markdown marks, links and list marks
  are tinted with existing tokens; heading and strong text use a stroke (never a different font face or size),
  quotes a 3px rule in the padding, inline code and fences the hold tint. The source layer is presentational,
  updates changed lines and propagates fence state only as far as needed, and is suspended during IME composition
  (the native text is visible then). The engine still supplies the only semantic preview.
- Under the fields, in `--faint`: visible body character count and "Saved on this device HH:mm".
- Typing helps without surprises: Enter in a list item continues the list and Enter on an empty item ends it;
  Tab and Shift+Tab indent a list item on a keyboard; Ctrl/Cmd+B, I, K, E and Shift+X format bold, italic,
  link, inline code and strike. Typing a delimiter over selected text wraps it, never auto-closes an empty
  selection. Pasting an address over a selection makes a link. A picture chosen in the bar, pasted or dropped
  uploads to the first media server, as the composer's does; the line under the bar says so meanwhile, and
  Markdown is written at the captured caret or drop point when ready.
- Preview draws the draft through `article.preview` with the article view's own renderer. Both shows it beside
  the text, refreshed 300ms after typing stops. Both is the default for a fresh tab at 900px of tile or more;
  a chosen mode stays with the tab. The sticky preview scrolls independently below the bar and follows the
  caret or the top visible source line using one-based source lines on the engine's top-level preview blocks.
  Scrolling the preview itself suspends following until the next keystroke.

## Drafts and publishing

- Every change is kept on this device within half a second (`lkjstr:articles`, at most 40 drafts; the least
  recently edited beyond that are dropped). The tab keeps which draft it holds, so a reload or a reopened tab
  comes back to the same text. Closing a tab keeps its draft. An empty draft is not kept.
- The Articles home lists the kept drafts with their local update time in `yyyy/mm/dd HH:mm` format. A press
  continues one in Write. A published draft with no later change is not listed.
- Signed out or with a public key only, Publish stays in its place drawn off with the composer's line under the
  bar, and a press says why; drafts are kept all the same.
- Publish asks for a title and a body: missing either, the press puts the keyboard in the missing field and says
  so in one line under the bar. The `d` tag is made once per draft (a short time-based slug) and kept.
- While publishing, the line under the bar says what is happening: Signing, then Sending, then "Published on 3
  relays" with Open; or what failed with Retry. The text stays in the editor in every case.
  Leaving the editor does not lose the answer: the kept draft records a publication accepted later. If the page
  closes first, the draft remembers the signed event, and the next visit to Articles records it once one of the
  author's relays serves it (`article.relayed`). Until then a second Publish keeps the same address and first date.
- Editing an article keeps its `d` tag and `published_at`, so the address and the first publication date stay; the
  new event replaces the old one on relays. Update is offered only while the text differs from what was
  published.
- Relay drafts (kind 30024) are supported by the engine (`longForm.draft`); the editor does not offer them yet,
  because they are public and lava89 cannot list them back yet (see status.md).

## Checks

- Engine: native tests for each Markdown construct, unsafe addresses, literal HTML, nesting caps and a
  pathological input bound; tests for the tags of a new article, an edit and a draft.
- Interface: `pnpm shots` scenes for the card, the article view and the editor at 1440, 1024 and 390, both themes and languages.
