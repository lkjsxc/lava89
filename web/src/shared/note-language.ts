// Which language a note is in, on this device: by its letters where a script belongs to one language, else by eld's
// n-gram table (web/vendor/eld). Runs in the translation Worker, so the app never loads the table.
import { dictionary, languages, ngrams } from '../../vendor/eld/table.js';
import { scriptLanguage } from './note-script.ts';

// eld subtracts this from every stored score.
const BASE = 53;
// A wrong language offers the wrong download, so a guess is no answer: fewer n-grams than this (three short words),
// less than this average score an n-gram, or a lead over the next language of less than this share. Measured on real
// notes (docs/interface-translate.md).
const LEAST = 5;
const FIT = 22;
const LEAD = 0.12;
// Russian, Ukrainian and Bulgarian share more of their n-grams, and the letters below settle most of the rest.
const CYRILLIC_LEAD = 0.05;
// eld names Malay for both; Indonesian is the one with a model, and the two read alike.
const ALIAS: Record<string, string> = { ms: 'id' };

// Letters that settle what close neighbours share too many n-grams to tell: the languages that never write them.
const NEVER: readonly [RegExp, readonly string[]][] = [
  [/[ыэё]/i, ['uk', 'bg', 'sr']],
  [/[іїєґ]/i, ['ru', 'bg', 'sr']],
  [/[ñ¿¡]/i, ['pt', 'ca', 'it', 'fr']],
  [/[ãõ]/i, ['es', 'ca', 'it', 'fr']],
];

/** "a" is the first language, "A" the 27th. */
const letterIndex = (letter: string): number => {
  const code = letter.charCodeAt(0);
  return code >= 97 ? code - 97 : code - 39;
};

let table: Map<string, string> | undefined;
const read = (): Map<string, string> =>
  new Map(ngrams.split('\n').map((line) => line.split('\t') as [string, string]));

/** Links, mentions, hashtags, shortcodes and codes say nothing about the language; nor does a program's own message
 *  (JSON) or an encrypted text. */
const words = (text: string): string =>
  (/^\s*[{[]\s*["{[]/.test(text) ? '' : text)
    .replace(/https?:\/\/\S+|nostr:\S+|\b(?:npub|note|nevent|naddr|nprofile)1\w+/gi, ' ')
    .replace(/[#@]\S+|\S+@\S+|:\w+:|\w*\d\w*/g, ' ')
    .replace(/\S*[\w+/=]{25,}\S*|\S*[_=+{}\\|]\S*/g, ' ')
    .trim();

const bytes = new TextEncoder();
/** The 4-byte pieces of each word, three bytes apart, as eld takes them; at most about 350 bytes of text. */
function pieces(text: string): Set<string> {
  const found = new Set<string>();
  let room = 350;
  for (const word of text.toLowerCase().split(/[^\p{L}\p{M}'’]+/u)) {
    if (!word) continue;
    if (room <= 0) break;
    const raw = bytes.encode(word).subarray(0, 70);
    room -= raw.length + 1;
    const w = Array.from(raw, (b) => (b < 128 ? String.fromCharCode(b) : dictionary[b])).join('');
    let at = 0;
    for (; at + 4 < w.length; at += 3) found.add((at ? '' : ' ') + w.slice(at, at + 4));
    found.add(`${at ? '' : ' '}${w.slice(Math.max(0, w.length - 4))} `);
  }
  return found;
}

/** The note's language as a BCP 47 tag, or undefined when its words are too few, fit none or fit two alike. */
export function noteLanguage(text: string): string | undefined {
  const said = words(text);
  const script = scriptLanguage(said);
  if (script) return script;
  const found = pieces(said);
  if (found.size < LEAST) return undefined;
  table ??= read();
  const scores = languages.map(() => 0);
  for (const piece of found)
    for (const [, letter = 'a', score] of (table.get(piece) ?? '').matchAll(/([a-zA-Z])(\d+)/g))
      scores[letterIndex(letter)]! += Number(score) + BASE;
  for (const [letters, never] of NEVER)
    if (letters.test(said)) for (const tag of never) scores[languages.indexOf(tag)] = 0;
  const [best = 0, next = 0] = [...scores].sort((a, b) => b - a);
  const lead = /\p{Script=Cyrillic}/u.test(said) ? CYRILLIC_LEAD : LEAD;
  if (best < FIT * found.size || best - next < lead * best) return undefined;
  const tag = languages[scores.indexOf(best)];
  return tag && (ALIAS[tag] ?? tag);
}
