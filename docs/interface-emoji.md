# Interface specification: emoji

## Purpose

One emoji picker for the composer, reactions and private messages, a preview of what is under the pointer, the
keyboard or a resting finger, and the same information over any emoji wherever one is drawn. Index and rules:
[interface-specs.md](interface-specs.md). The owner asked for the picker on 2026-11-20 (mail 1699) and for the
preview and the popover the same day (mail 1704), for every emoji (mail 1922). Engine side: [emoji-sets.md](emoji-sets.md).

## Shared rules

- One picker (`web/src/views/emoji-picker.ts`) serves every place; the place only decides what a pick does: insert
  into the composer, react to a note, insert into a private message.
- Every part has its size before anything is in it. The reader's sets arriving, the Unicode table arriving, the
  preview changing or a search narrowing the grid never move the panel, the search field, the categories or the
  grid's position on screen.
- Emoji are drawn by a colour emoji font before any text font: a system font with monochrome copies never wins.
- Pointer, keyboard and touch reach everything; no part needs a hover to be used.

## E1 The picker

Structure, top to bottom, in a floating panel under the button that opened it (above it when there is no room):

1. Search field and the skin tone button (an open hand in the chosen tone). Pressing the tone button puts six
   tones in the field's place as a radio group (`emoji.tone`, `emoji.tone0` to `emoji.tone5`); a choice puts the
   field back. The tone is kept on the device and applies to every emoji that has tones.
2. Categories (`emoji.cats`): a clock for frequently used, the custom tab (E4), then one emoji for each Unicode
   category (`emoji.cat0` to `emoji.cat8`). At rest they are grey; the one in view is in colour with the tab bar's
   indigo line. A press goes to that section, and empties a search first. The row scrolls sideways when it holds
   more than fits; it never grows with the reader's sets.
3. The grid: sections with a sticky quiet heading. Frequently used (`emoji.frequent`), then the custom tab's
   sub-groups (E4), then the nine Unicode categories. A search replaces the sections with the matches, best first:
   one unnamed list, or for a reader with custom emoji, two headed lists (E4).
4. The preview strip (E2).

Frequently used follows [E8](interface-emoji-own.md): device picks merge with the selected account's newest own
kind-7 reactions, including public-key readers. The latest choice leads, then a count with a two-week half-life;
at most 16 are shown. Device choices remain for composer-only use and signed-out readers, with 48 kept locally.
The engine supplies up to 48 account choices from 500 reactions and refreshes on opening after ten minutes.
Opening never waits; closing or changing accounts releases the lookup. A custom identity is source, code and
picture URL; an older source's count keeps its age when merged with a recent pick. History is never saved in UI storage.
While the picker is open the row keeps its order: what it shows stays in place and a refresh only fills free places
after it, so reactions from another client never move a pick under the finger; the new order shows at the next opening.

Search: names, shortcodes and other words, in English and Japanese whatever the interface language; katakana and
hiragana, full and half width are the same. A whole word beats the start of one; a word found inside another counts
only for Japanese. The emoji's own name or shortcode, a common reaction, and the reader's own custom code lift a
match. A typed or pasted emoji is offered first, named when it is known. No match: `emoji.none`, centred.

Keyboard: the field has it on a mouse device; on touch the grid does, with no on-screen keyboard. Enter takes the
first match (the one the strip shows). Down enters the grid; the arrows walk it row by row across sections, Home and
End go to the ends, Up from the first row returns to the field. One cell takes Tab. Left and Right walk the
categories and the tones. Escape closes and gives the keyboard back to what opened it.

Pointer and touch: a press picks. A finger resting on a cell shows it in the strip and does not pick.

Data: the Unicode table (Emoji 16.0 and earlier, names in both languages, shortcodes, five tones) is built from the
pinned emojibase-data package into one hashed JSON file, kept by the offline shell. The table is loaded at composer
intent, when the picker is opened, or when a reader first comes to an emoji in text. Until it
arrives, or if it cannot be had, the common reactions of `shared/emoji-data.ts` are offered. The reader's custom
emoji come from the engine's `emoji` source, which the open picker keeps visible; the last ones seen are drawn at
once on the next opening. Pictures load lazily and keep their cell, also when sets or the table arrive (the grid moves
a drawn picture rather than drawing it again), and a picture that fails shows its code in small type.

Picks: a Unicode pick is the glyph in the chosen tone. A custom pick puts `:code:` in the text and its tag
(`code`, `url`, and `address` when known) on the note draft or the reaction; a private draft keeps code and
picture only. A held reaction is told apart by emoji and picture.

## E2 The preview strip

A fixed band at the foot of the picker, 88 px tall under a hairline, that never takes a press. It shows one emoji
large (72 px; the owner asked for it large on 2026-11-20) with, beside it, its name in the interface language (the
Japanese name in Japanese, the English one otherwise) and its shortcode in faint type; for a custom emoji, its
`:code:` and its set (or `emoji.mine`). It describes, in order: the cell under the pointer, the cell a resting finger
holds, the cell with the keyboard, and while a search is typed, the first match. Otherwise it is empty and keeps its
height.

## E3 The emoji popover

Over an emoji in note text, a name, a profile or a reaction chip, custom or Unicode: the emoji at 72 px in a small
floating box above it (below it when there is no room). Beside a custom emoji, its `:code:`; beside a Unicode one,
its name in the interface language (the Japanese name when the table has one, the English one otherwise) and its
`:shortcode:` in faint type, as in the strip (E2). The owner asked for Unicode parity on 2026-11-20 (mail 1922).
It appears after a moment under the pointer, under a resting finger (whose press then neither opens the note nor
reacts), and at once while the keyboard is on it. An emoji standing alone (note text, a message, a bio, an act, a
notification's mark) is one tab stop; one inside a name, a quoted note or a button (a reaction, a mention, a
notification's excerpt) takes none of its own: that name, mention, reaction button or excerpt with the keyboard
shows the popover of its first emoji.
The Unicode popover takes no pointer events. A custom popover adds Add to my emoji and, for a signed set address,
Add set (E8); its buttons and status line accept pointer and keyboard interaction. Down from its originating
keyboard control enters the actions; Tab does so only from a standalone focused custom emoji. Names, mentions,
reaction buttons and excerpts keep their normal Tab order, so collecting does not interrupt navigation between primary controls.
Escape restores the originating control. A hover popover never takes keys from another field.
Outside presses, scrolling and blur close the popover; keys outside its action path dismiss it.
The emoji it describes have no tooltip of their own.

Unicode emoji are found in text one grapheme at a time, so a flag, a keycap, a toned emoji or a joined (ZWJ)
sequence is one emoji. Symbols that are text unless asked otherwise (copyright, arrows, the play sign) stay text
unless written with the emoji selector. Each emoji is an inline mark around its characters: text order, wrapping,
selection and copying are those of the text, and a press on one still opens its note. Names come from the same
Unicode table as the picker's, asked for when the pointer, a finger or the keyboard first comes to a Unicode emoji
(or reused if already loaded). Until it arrives, or when it cannot be had, the popover shows the emoji alone at once;
a name that arrives later is drawn only if the popover still shows that emoji.

Custom emoji pictures in text load ahead of the reader: a picture is asked for when its row comes within one and a
half tile heights of what the tile shows (a browser's own lazy loading waits inside a scrolling tile until it is in
view), so its width, or the code that replaces a failed one, settles out of sight; above the reading place the
anchor absorbs it. Until then it is a quiet box of the line's height.

## E4 The custom emoji tab

The owner asked for it on 2026-11-21 (overnight goal 1, mail 2188); Layout A of the Gemini design of 2026-11-20.

- One button in the row of categories, after the clock: two sparkles, named `emoji.custom`. It is there for every
  reader, so the help below can be found. It is lit while any of its sub-groups is in view, and a press (or Enter
  on it, after the arrows) goes to the first of them.
- Its sub-groups, in the engine's order, each under its own sticky heading: the reader's own list (`emoji.mine`,
  kind 10030 direct entries), then each set the list names (kind 30030, by title). A sub-group is kept apart by a
  stable source coordinate: the owner's kind-10030 list, or the exact kind-30030 set address. Titles confer no
  identity, so two sets with one title stay two. The keyboard walks them row by row like any section.
- Nothing yet (no list, or none cached): under the `emoji.custom` heading, one quiet line, `emoji.customHelp`. It is
  help pointing to Settings, Custom emoji; it stays true while a first opening asks for sets, which replace it on arrival.
- At the engine's 4,096-row bound (Post 346645; one full published set fits), one quiet line follows the last
  sub-group and the custom matches of a search: `emoji.customBound`, so a cut list is never silent.
- When the reader's list names more sets than the engine reads (`SubState.limited`, the first 32 in list order), one
  quiet line in the same places says so, `emoji.setsLimited`, before any row-bound line and whatever the row count.
- Search stays global. For a reader with custom emoji the matches come in two headed lists, `emoji.custom` and
  `emoji.standard`; the list holding the best match goes first, so Enter and Down take the same emoji as before. A
  typed `:code` searches by shortcode, colons ignored. A reader with no custom emoji sees one unnamed list.
- Frequently used stays one list for both kinds (custom picks keep their picture and set). The strip (E2) shows a
  custom emoji at 72 px with its `:code:` and its set.
- Management is in Settings, not a separate tab. E8 adds direct emoji and set references by address, plus collecting
  from a note's custom-emoji popover. Search remains in this picker; browsing a global catalogue and editing set contents are absent.

## E6 Ready before the picker opens

The December 3 owner request brings likely picker choices forward from the open
action to composer intent. A visible composer starts one warm-up after 160 ms,
or sooner when the pointer reaches its button or the button takes focus.
Warm-up waits for the engine, and stops when the composer hides, the account
changes, or a post waits for its outcome. Data Saver and slow-2G/2G disable
speculation. A signed-out composer can warm the shared Unicode table.

For the current account the shared relay planner can read its verified public
kind-10030 list and the first two named sets, each on one connected configured
read relay. Set requests skip already cached coordinates and use the planner's
lowest priority. Own-reaction history uses its existing ten-minute freshness
and shared finite lookup. These subscriptions close after at most 2.5 seconds.
The opened picker uses its normal sources to refresh the full list and history.

The browser's shared image loader tries up to eight distinct likely HTTPS
pictures, three at once. Frequent choices lead, then the first available
picture per source, then remaining early rows. It reuses decoded images and
holds up to eight newly decoded pictures of at most one megapixel each for
one minute. It uses the browser's ordinary image cache. A speculative failure
leaves the normal picker free to retry when it shows that picture.

## E7 Two emoji under one shortcode

- An emoji is its source, shortcode and picture URL together. The source is the reader's own list or one set, by
  address. The same code from two sources, or with two pictures, makes two emoji, and both appear and both work.
- In the picker, each sub-group shows all of its emoji: none is hidden because another source has the same code. A
  search for `:code` lists every emoji with that code, once per picture, keeping the first source. The strip (E2)
  and the popover (E3) show the set's title, or `emoji.mine`, under the code, so two cells that look alike can be
  told apart. In a search with a collision, each of those cells also carries its set's title in its accessible
  name.
- A reaction carries the chosen emoji's own code, URL and set address, with an unchanged shape. When a draft
  already uses a code with another picture, the next pick under that code goes in as `:code_2:` (then `_3`), with an
  `emoji` tag of its own, so the note shows both pictures. Private drafts work the same way.
- Incoming notes, names and reactions are drawn only from their own `emoji` tags, never from the reader's emoji.
  Reaction chips are one per code and picture. Two chips with one code stand side by side, each with its own count
  and its own removal. Their popover names the set when the tag carries the address of a set the device knows
  **and that set holds the same picture**, and otherwise says `emoji.from` with the picture's host.
- Engine ([emoji-sets.md](emoji-sets.md)): one row per source, code and URL, keyed
  `emoji:<source>:<code>:<url hash>`. Direct entries no longer hide set entries, and the first set no longer hides
  later ones. The 4,096-row bound counts these rows; at the bound the custom tab says so.

Scenes: `emoji-collision` (two `:pien:` from two sets, the strip on the second), `emoji-collision-chips`.

## E8 Own history and Settings

[interface-emoji-own.md](interface-emoji-own.md) specifies the implemented history, management and collecting surface.
Writes merge one membership into the newest verified 10030 and preserve opaque content. Saved needs relay acceptance; failures offer Retry.

## Scenes

`pnpm shots -- --scenes=emoji-preview,emoji-search,emoji-tones,emoji-peek,emoji-peek-keys,emoji-reaction` and the
Unicode `emoji-peek-unicode`, `-unicode-name`, `-unicode-keys` and `-unicode-reaction` (in `web/`); E4 has
`emoji-custom`, `emoji-custom-search` and `emoji-custom-empty` (the mock's `emoji: 'none'`). Desktop points
with a mouse, and the `-keys` scenes use Tab; at 390 the scenes use touch and a long press.
Each scene checks what it shows: the grid does not move while the preview changes, the strip and Unicode popover take no
press, and a long press neither picks, opens nor reacts. The custom popover's explicit E8 buttons remain pressable.
`pnpm smoke` adds the keyboard path through the picker, to the custom tab
and to a note's custom and Unicode emoji, a name and a mention, and that a press on either emoji still opens its note.
