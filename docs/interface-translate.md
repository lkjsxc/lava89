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
- Language: the browser's LanguageDetector when its best guess has confidence 0.5 or more, else a script check
  (kana ja, hangul ko, Han alone zh). The target is the interface language.
- Engine: the browser's Translator (desktop Chrome and Edge 138+). Shots: `translate`, `translate-download`,
  `translate-none`, with the browser APIs stood in for in the page.

## T2 Downloadable engine (Worker and cache built)

Build with `LAVA89_OFFLINE_TRANSLATION=1` to include the optional Bergamot Worker.
The default build disables the engine. The same-origin Worker code can be part of the offline shell.
Mozilla Remote Settings supplies the pinned single-threaded WASM and models after consent.
The Mozilla CDN refuses Chromium requests. A flagged build for Chromium, including Android,
can use a same-origin static directory through `LAVA89_OFFLINE_TRANSLATION_ASSET_BASE`.
Initial directions are Japanese to English (59,729,687 bytes) and English to Japanese
(54,562,072 bytes). The directions share one 4,960,506-byte runtime.

`offlineTranslation` in `web/src/shared/offline-translator.ts` exposes:

- `enabled()` reports whether the flagged build and platform support this path.
- `plan(from, to)` returns `ready` with `{cachedBytes, downloadBytes}`, or `unsupported`
  for other directions. The estimate uses local cache metadata.
- `translate(text, from, to, options?)` can run from verified cached bytes, or
  returns `consent` with the updated plan when any are missing. Pass
  `allowDownload: true` only for an expressly approved request.
  `onProgress(loaded, total)` counts prepared bytes of the full pair.
  Pass an AbortSignal as `signal` to cancel the request. Output is plain text in `{k: 'done', text}`.
  Other results include `failed`, `busy`, `cancelled` and `too-long`
  (16,384 UTF-16 code units). Each operation releases the Worker and its WASM
  memory. An interrupted download can leave verified files available for reuse.
- `remove()` clears both directions and the shared runtime from IndexedDB.
  Cross-tab locking serializes reads, writes and removal.

`translateText` can reuse installed models when the browser's Translator does not
offer the direction. Only the standalone API accepts download approval. Consent, download feedback,
a way to specify source language if detection fails, and the Settings cache removal
surface await the UI half of queue item 3.
Source and licensing are recorded in [Bergamot source](../web/vendor/bergamot/SOURCE.md).

### Same-origin asset hosting

Build with `LAVA89_OFFLINE_TRANSLATION_ASSET_BASE=/translation-assets` or another
absolute same-origin directory. Under it, serve the exact files over HTTPS at the
relative paths in `web/src/shared/translation-models.ts`. The bytes can live
outside the app archive and offline shell inventory. The Worker applies the same
consent, size, and SHA-256 checks, and no note text goes to the asset host.
