// People's names are relay text: any length, with line breaks and blank padding if the writer likes. A name is drawn
// as one line (`oneLine`), and inside a sentence of the interface (a field's hint, a toast, a question, a menu item)
// it is cut (`sentenceName`), so the sentence stays a sentence. Pure, tested, and linear in the name: a name of 2000
// blanks is drawn many times over in a feed.

/** Blank to a reader: white space, and the letters that draw nothing (braille blank, Hangul fillers, zero width). The
 * zero-width joiner is not here, as it holds joined emoji together. */
const BLANK = '\\s\\u2800\\u3164\\uFFA0\\u200B\\u2060';
const BREAK = '\\n\\v\\f\\r\\u0085\\u2028\\u2029';
/** A run of blanks or any line break becomes one space; a lone blank (山田　太郎) stays as written. */
const RUNS = new RegExp(`[${BLANK}]{2,}|[\\t${BREAK}]`, 'gu');
const ENDS = new RegExp(`^[${BLANK}]|[${BLANK}]$`, 'gu'); // after RUNS, at most one at each end
/** Marks that turn the direction of what follows them. Rows isolate a name; a hint or a toast is one plain string. */
const TURNS = /[\u202A-\u202E\u2066-\u2069]/g;
/** Something a reader sees: neither blank, nor a control or format mark, nor a bare variation selector. */
const DRAWN = /(?![\u2800\u3164\uFFA0]|\u115F|\u1160|\uFE0E|\uFE0F)[^\p{Cf}\p{Cc}\p{Z}]/u;

/** The name on one line; empty when nothing in it would be drawn. */
export const oneLine = (name: string): string =>
  DRAWN.test(name) ? name.replace(TURNS, '').replace(RUNS, ' ').replace(ENDS, '') : '';

/** Room for a name in a sentence, in columns: a Latin letter takes one, a kana, kanji or emoji two. A Japanese hint
 * around it still fits one line of a phone's reply field. */
export const SAID = 28;
/** Room for a name that heads its own page, before it folds. */
export const HEADED = 80;

const CODE = /(:[A-Za-z0-9_-]{1,64}:)/;
const WIDE =
  /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]|\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u{20000}-\u{3FFFD}]/u;
let graphemes: Intl.Segmenter | undefined;

/** The name on one line, ended with "…" past `room` columns. An emoji, joined or custom (`:code:`), is never cut in
 * two. Letters stacked with marks count as one column, so the characters kept are bounded too. */
export function cutName(name: string, room = SAID): string {
  const line = oneLine(name);
  if (line.length * 2 <= room) return line;
  graphemes ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  let used = 0;
  let kept = '';
  for (const part of line.split(CODE)) {
    const code = CODE.test(part);
    for (const unit of code ? [part] : graphemes.segment(part)) {
      const text = typeof unit === 'string' ? unit : unit.segment;
      used += code || WIDE.test(text) ? 2 : 1;
      if (used > room || kept.length + text.length > room * 8) return `${kept.trimEnd()}…`;
      kept += text;
    }
  }
  return line;
}

/** Where a writer set a short name apart from what surrounds it: a line break, or padding no name has inside it. */
const APART = new RegExp(`[${BREAK}]|[${BLANK}]{4,}`, 'u');
const LETTER = /[\p{L}\p{N}]/u;
/** The name as a sentence of the interface says it: the first part with a letter in it that the writer set apart (not
 * an ornament around it), else the whole; then cut. */
export function sentenceName(name: string): string {
  const parts = name.split(APART).map(oneLine).filter(Boolean);
  const own = parts.find((part) => LETTER.test(part));
  const said = cutName(own ?? parts.join(' '));
  return own && parts.length > 1 && !said.endsWith('…') ? `${said}…` : said;
}
