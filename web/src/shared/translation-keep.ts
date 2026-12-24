// What a translation must hand back unchanged. The models read links, Nostr addresses and emoji as words: they put a
// space into a link, change letters of an address and drop an emoji. So only the words between them are translated.

/** Links, Nostr addresses, and the emoji a line opens or closes with. An emoji inside a sentence stays with it, since
 *  the words on both sides need each other. */
const EMOJI = String.raw`(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|\u200d|\ufe0f)`;
const KEEP = new RegExp(
  [
    String.raw`https?:\/\/\S+`,
    String.raw`nostr:\w+`,
    String.raw`\b(?:npub|note|nevent|naddr|nprofile)1\w{20,}`,
    `^ *${EMOJI}(?: |${EMOJI})*`,
    `${EMOJI}(?: |${EMOJI})*$`,
  ]
    .join('|')
    .replace(/^.*$/s, '($&)'),
  'gmu',
);

/** Pairs of Markdown bold marks around words of one line, or a link, whose own `**` stay. The pair may close after a
 * space ("**LIVE **") or, after a stop, right before a word ("**Note:**this"). A power (2**3) or a path (src/**) is
 * not one, and `__` is left alone, as names in code carry it. */
const BOLD =
  /(https?:\/\/\S+)|(?<![\w*\\/])(\*{2,3})(?=[^\s*/])([^\n]*?[^*\\])\2(?:(?<=[^\s*]\*+)(?![\w*])|(?<=[:：!！?？.。]\*+)(?!\*)|(?<=\s\*+)(?=\s|$))/gmu;

/** `text` without its bold marks. A model takes them for words and answers with one of the two, or puts them around
 *  other words, so a translation says the words plainly; the note above it keeps its marks. */
export const withoutBold = (text: string): string =>
  text.replace(BOLD, (_, link?: string, _marks?: string, words?: string) => link ?? words ?? '');

/** Translates the words of `text` with `step`, which takes and answers them in order, and puts everything else back
 *  where it was. Undefined when a model answered nothing for words it was given. */
export async function translateWords(
  text: string,
  step: (words: readonly string[]) => Promise<readonly string[] | undefined>,
): Promise<string | undefined> {
  const parts = text.split(KEEP).map((part, i) => {
    const [, before = '', words = '', after = ''] = /^(\s*)([\s\S]*?)(\s*)$/.exec(part) ?? [];
    return { part, before, words, after, said: i % 2 === 0 && /\p{L}/u.test(words) };
  });
  const said = parts.filter((p) => p.said).map((p) => p.words);
  if (!said.length) return text;
  const answers = await step(said);
  if (!answers || answers.some((words) => !words.trim())) return undefined;
  let next = 0;
  return parts
    .map((p) => (p.said ? p.before + (answers[next++] ?? '').trim() + p.after : p.part))
    .join('')
    .trim();
}
