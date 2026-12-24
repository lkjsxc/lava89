# Translate a note

## Purpose

T1: read a note written in another language (owner Post 180992, 2026-12-09: translation with a licence that suits
an Apache-2.0 client, at no cost). Everything runs on the reader's device; no translation service is used.

## T1 Translate in the note menu (built)

- The note's "..." menu offers `menu.translate` right after the moment entry, on every note with words in it
  (`fullText` not blank; a note without words has nothing to translate). While the translation is shown the
  entry reads `menu.untranslate`.
- The translation stands under the note's body and above its actions: a `.trans` block with a 2px `--sep` rule
  at its left, a 12.5px `--faint` line (`.tline`) and then the translated words as `.text` in the body size,
  marked with the interface language. No new colour, shadow or motion.
- States of the line: working `translate.working`; model downloading `translate.download` with a percentage;
  done `translate.from` with the language's name from `Intl.DisplayNames`; already in the interface language
  `translate.same`; pair not offered `translate.pair`; language not known `translate.unknown`; no on-device
  translator `translate.unsupported`; failed `translate.failed` with `translate.retry`. Each state has
  `translate.hide`.
- Shown translations are part of the tab's reader state (`NoteState.translated`), so a redrawn or remounted note
  keeps it. Finished translations are kept in memory (200 texts) and translator sessions (4 pairs).
- Language: the browser's LanguageDetector when its best guess has confidence 0.5 or more, else lava89's own
  detector (`note-language.ts`): letters settle languages with a script of their own, and letter-group counts from
  [eld](../web/vendor/eld/SOURCE.md) the rest. It runs in the translation Worker and needs no download. Chinese
  notes are told apart as simplified (`zh`) and traditional (`zh-Hant`). The target is the interface language.
- A wrong guess would offer the wrong download, so the detector answers only when the words are enough and clearly
  nearer one language than the next. It also knows 17 languages without a model (Slovak, Slovenian, Filipino and
  others), so their notes are named instead of taken for a neighbour. JSON, encrypted text and codes have no language.
  Measured on 3,485 long public notes that fastText was sure of, whole and cut to 5, 8 and 14 words (2026-12-23):
  notes in a language without a model were offered another language's in 2.2% of cases, before 33.2%; machine text 6%,
  before 33%. Whole notes are told right almost as often as before (94% in Finnish, 96% or more in the others). Of
  5-word notes in close languages (Spanish, Russian, Swedish) about 3 in 10 now read `translate.unknown`, where the
  reader can name the language.
- Links, Nostr addresses and the emoji a line opens or closes with are not given to a model, which would change them
  (`translation-keep.ts`). Pairs of bold marks (`**`) are taken away first: a model gave back one of the two.
  A model that answers nothing gives `translate.failed`, never an empty translation.
- Engine: the browser's Translator (desktop Chrome and Edge 138+). One that gives no answer in 3 seconds, or makes no
  progress on its model for 20, is passed over for the models of T2. Shots: `translate`, `translate-download`,
  `translate-none`, with the browser APIs stood in for in the page.

## T2 Downloadable engine (on)

Every build includes the Bergamot Worker, and it is part of the offline shell.
After consent the Worker fetches the pinned single-threaded WASM and models from Mozilla Remote Settings.
The host serves the same files at `/translation-assets`, because the Mozilla CDN refuses requests from Chromium, Android included.
See [same-origin asset hosting](#same-origin-asset-hosting).

Directions (`translation-pairs.ts`): English to Japanese, and into English from ja es pt de fr zh zh-Hant it ru th
pl ko nl cs fi tr ar vi ro id sv uk. These are the languages at least five people wrote in, in a sample of 56,545
public notes from seven relays over a week (2026-12-23). Mozilla has models only to and from English, so another
language reaches Japanese through English (`offlineRoute`), and the done line says so (`translate.fromVia`).

Read against the source, about 30 public posts a language into English (2026-12-23, by Claude, not by native readers):
all 22 give the sense of most posts, so none was left out. News, notices and plain sentences read well. Slang, puns and
missing accents often come out wrong, most in Vietnamese, Turkish, Ukrainian, Korean and traditional Chinese. Japanese
through English is understandable but loses more, above all who is speaking and the tone.

| Download, once | Size |
| --- | --- |
| Runtime, shared by all | 5.0 MB |
| A language into English | 14 to 36 MB |
| English into Japanese | 34.9 MB |

Files are fetched as Zstandard and stored unpacked (22 to 55 MB a direction). The size and SHA-256 of each file
are checked as served and again once unpacked. `translation-model-list.ts` pins them, one line a file. To refresh
it, read Mozilla's `translations-models-v2` records, take the small release of each direction, and change this
list, `web/tests/fixtures/translation-assets.json` and the GitOps manifest together.

`offlineTranslation` in `web/src/shared/offline-translator.ts` exposes:

- `enabled()` reports whether the browser can run it (a Worker, Web Locks and WebAssembly).
- `language(text)` answers the note's language or undefined. It does not wait for a running translation.
- `plan(from, to)` returns `ready` with `{cachedBytes, downloadBytes}`, or `unsupported`
  for other directions. The estimate uses local cache metadata.
- `translate(text, from, to, options?)` can run from verified cached bytes, or
  returns `consent` with the updated plan when any are missing. Pass
  `allowDownload: true` only for an expressly approved request.
  `onProgress(loaded, total)` counts prepared bytes of the full route.
  Pass an AbortSignal as `signal` to cancel the request. Output is plain text in `{k: 'done', text}`.
  Other results include `failed`, `busy`, `cancelled` and `too-long`
  (16,384 UTF-16 code units). Each operation releases the Worker and its WASM
  memory. An interrupted download can leave verified files available for reuse.
- `remove()` clears every direction and the shared runtime from IndexedDB.
  Cross-tab locking serializes reads, writes and removal.

`translateText` uses the browser's Translator when it offers the direction, else the installed models. It
fetches nothing without `allowDownload`, which only the reader's Download or Try again in the note sets.
The transport serves one request at a time. A request cancelled before or during its wait answers
at once without starting a Worker. The transport releases its waiting listener on settlement so an
abort in the same turn as the Worker result still wins. `stored()` returns the bytes kept (the shared
runtime counted once) and each direction's plan, reading no payload.

### T2 surfaces (built)

All in the note's `.trans` block, in the same faint line, no new colour:

- Consent: `translate.consent` names both languages, the size still to download, the source
  (Mozilla, or `translate.consentHere` for a same-origin build) and that notes never leave the device.
  The same line has the source-language select, since a wrong guess would download the wrong model.
  Under it a `.btn` `translate.get` ("Download 40.9 MB") and Hide. Nothing is fetched before the press.
- Progress: `translate.getting` with the percentage and size of the agreed download only (files
  already here are not counted), with `translate.cancel`. Progress rewrites the words only, so
  Cancel keeps focus and hover. Cancel ends the request and asks again with what is left.
  Then `translate.working` until the words come. The block is `aria-busy` while working.
- Outcome: the translation as in T1; a failed download says `translate.getFailed` and Try again
  downloads again; `translate.tooLong` for text over the Worker's limit. Hide, or Hide translation in
  the menu, ends a running request. A note redrawn while downloading waits for that download.
- Source language: when the language is unknown, already the interface language, or a pair the
  device cannot translate, the line offers the languages this
  device can translate into the interface language: one is a link (`translate.fromOne`), more a
  select (`translate.choose`). The choice is kept in `NoteState.translateFrom`.
- Settings, Reading, `set.translation` (only where `enabled()`: elsewhere nothing is stored):
  each direction with files here, whole or partly (with what is left); the total; Remove
  asks inline (`translation.ask`, Remove or Keep) and reads the store again. A finished download in
  any tab panel refreshes an open Settings tab.

Shots `translate-consent`, `translate-getting`, `translate-choose` and `translate-stored` stand in for the
Worker in the page. `translate-none` also hides WebAssembly, so it shows a browser that can run neither engine.
Source and licensing are recorded in [Bergamot source](../web/vendor/bergamot/SOURCE.md).

### Same-origin asset hosting

The build reads models from `/translation-assets`. `LAVA89_OFFLINE_TRANSLATION_ASSET_BASE` names another
absolute same-origin directory. Under it the host serves the exact files over HTTPS at the relative paths in
`web/src/shared/translation-model-list.ts`. The files stay out of Git, the app archive and the offline shell inventory.
For lava89.lkjsxc.com, GitOps `ops/lkjstr.py assets` fetches them from Mozilla and checks each size and SHA-256
against its pinned copy of the same list. It places only matching files and serves them as immutable.
Change both lists together. The Worker applies the same consent, size and SHA-256 checks, and no note text
goes to the asset host. Serve them as `public, max-age=31536000, immutable` with the workspace headers.
Use `application/wasm` for `.wasm` and `application/octet-stream` for `.zst`. A missing file returns an
uncached 404. Without the files, Download fails and the reader can try again; nothing else changes.
