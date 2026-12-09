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

## T2 Downloadable engine for every browser (next)

Firefox, Safari and phones have no Translator. The pick (report `translation.md`) is Bergamot, the engine of
Firefox Translations (MPL-2.0 engine and models), in a Worker behind the same `translateText`: asked once before
a download of about 55 MB per direction, progress in the same line, files fetched from Mozilla's Remote Settings
CDN by pinned hash, verified, kept in Cache Storage, with a size line and Remove in Settings. Not built yet.
