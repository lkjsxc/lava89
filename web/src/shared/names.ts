// People's names are relay text: any length, with line breaks and blank padding if the writer likes. A name is drawn
// as one line (`oneLine`), and inside a sentence of the interface (a field's hint, a toast, a question, a menu item)
// it is cut (`sentenceName`), so the sentence stays a sentence. Pure, tested.

/** Blank to a reader: white space, and the letters that draw nothing (braille blank, Hangul fillers, zero width). The
 * zero-width joiner is not here, as it holds joined emoji together. */
const BLANK = '\\s\\u2800\\u3164\\uFFA0\\u200B\\u2060';
const EDGES = new RegExp(`^[${BLANK}]+|[${BLANK}]+$`, 'gu');
/** A run of blanks or any line break becomes one space; a lone blank (山田　太郎) stays as written. */
const RUNS = new RegExp(`[${BLANK}]{2,}|[\\t\\n\\v\\f\\r\\u0085\\u2028\\u2029]`, 'gu');
export const oneLine = (name: string): string => name.replace(EDGES, '').replace(RUNS, ' ');

/** Room for a name in a sentence, in columns: a Latin letter takes one, a kana, kanji or emoji two. A Japanese hint
 * around it still fits one line of a phone's reply field. */
export const SAID = 28;
/** Room for a name that heads its own page, before it folds. */
export const HEADED = 80;

const CODE = /(:[A-Za-z0-9_-]{1,64}:)/;
const WIDE =
  /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]|\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u{20000}-\u{3FFFD}]/u;
let graphemes: Intl.Segmenter | undefined;

/** The name on one line, ended with "…" past `room` columns. An emoji, joined or custom (`:code:`), is never cut in two. */
export function cutName(name: string, room = SAID): string {
  const line = oneLine(name);
  if (line.length * 2 <= room) return line;
  graphemes ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  let used = 0;
  let kept = '';
  for (const part of line.split(CODE)) {
    const units = CODE.test(part)
      ? [part]
      : (function* () {
          for (const s of graphemes.segment(part)) yield s.segment;
        })();
    for (const unit of units) {
      used += CODE.test(unit) || WIDE.test(unit) ? 2 : 1;
      if (used > room) return `${kept.trimEnd()}…`;
      kept += unit;
    }
  }
  return line;
}

/** Where a writer set a short name apart from what follows it: a line break, or padding no name has inside it. */
const APART = new RegExp(`[\\n\\v\\f\\r\\u0085\\u2028\\u2029]|[${BLANK}]{4,}`, 'u');
/** The name as a sentence of the interface says it: the part the writer set apart, else the whole, and cut. */
export function sentenceName(name: string): string {
  const [head = '', ...rest] = name.replace(EDGES, '').split(APART);
  const said = cutName(head);
  return rest.length && !said.endsWith('…') ? `${said}…` : said;
}
