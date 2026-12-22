// Which language a note is in, on this device: by its letters where a script belongs to one language, else by eld's
// n-gram table (web/vendor/eld). Runs in the translation Worker, so the app never loads the table.
import { dictionary, languages, ngrams } from '../../vendor/eld/table.js';
import { scriptLanguage } from './note-script.ts';

// eld subtracts this from every stored score.
const BASE = 53;
// Fewer n-grams than this (one short word) is a guess.
const LEAST = 3;
// eld names Malay for both; Indonesian is the one with a model, and the two read alike.
const ALIAS: Record<string, string> = { ms: 'id' };

let table: Map<string, string> | undefined;
const read = (): Map<string, string> =>
  new Map(ngrams.split('\n').map((line) => line.split('\t') as [string, string]));

/** Links, mentions, hashtags, shortcodes and codes say nothing about the language. */
const words = (text: string): string =>
  text
    .replace(/https?:\/\/\S+|nostr:\S+|\b(?:npub|note|nevent|naddr|nprofile)1\w+/gi, ' ')
    .replace(/[#@]\S+|\S+@\S+|:\w+:|\w*\d\w*/g, ' ')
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

/** The note's language as a BCP 47 tag, or undefined when its words are too few or fit none. */
export function noteLanguage(text: string): string | undefined {
  const said = words(text);
  const script = scriptLanguage(said);
  if (script) return script;
  const found = pieces(said);
  if (found.size < LEAST) return undefined;
  table ??= read();
  const scores = languages.map(() => 0);
  for (const piece of found)
    for (const [, letter = 'a', score] of (table.get(piece) ?? '').matchAll(/([a-z])(\d+)/g))
      scores[letter.charCodeAt(0) - 97]! += Number(score) + BASE;
  const best = Math.max(...scores);
  const tag = best > 0 ? languages[scores.indexOf(best)] : undefined;
  return tag && (ALIAS[tag] ?? tag);
}
