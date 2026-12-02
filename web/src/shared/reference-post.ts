// Which references of a body become post cards, which stay words, and what a short link says (docs/design.md,
// Embedded posts). Pure: the views draw what this decides.
import type { Author, ReferenceSegment, Segment } from '../engine/protocol.ts';

/** A reference whose target the engine could name: a post card, a loading card or a truthful gone line. */
export type Target = ReferenceSegment & { readonly quote: NonNullable<ReferenceSegment['quote']> };
export const hasTarget = (s: Segment): s is Target => s.k === 'ref' && s.quote !== undefined;

/** Cards shown at once under one body; the rest wait behind "+N". */
export const CARD_LIMIT = 3;

const TAB = /[ \t]*/;
/** Does the segment at `at` stand alone on its line? Only text holds line breaks. */
export function standalone(list: readonly Segment[], at: number): boolean {
  const edge = (s: Segment | undefined, before: boolean): boolean => {
    if (!s || s.k !== 'text') return !s || s.k === 'ref';
    const rest = before
      ? s.text.replace(new RegExp(`${TAB.source}$`), '')
      : s.text.replace(TAB, '');
    return rest === '' || (before ? rest.endsWith('\n') : rest.startsWith('\n'));
  };
  return edge(list[at - 1], true) && edge(list[at + 1], false);
}

export type Plan = {
  /** The body's own words: standalone resolved references leave it, the rest stay as short links. */
  readonly inline: readonly Segment[];
  readonly shown: readonly Target[];
  readonly hidden: readonly Target[];
};

/** `drawn`: posts a card already shows beside this body (a note's own quote cards), never drawn twice. */
export function planReferences(
  list: readonly Segment[],
  drawn: ReadonlySet<string> = new Set(),
  limit = CARD_LIMIT,
): Plan {
  const seen = new Set(drawn);
  const cards: Target[] = [];
  const inline: Segment[] = [];
  list.forEach((s, at) => {
    const own = hasTarget(s) && standalone(list, at);
    if (hasTarget(s) && !seen.has(s.quote.id)) {
      seen.add(s.quote.id);
      cards.push(s);
    }
    if (!own) inline.push(s);
  });
  // A card's line break goes with it: no blank tail where a trailing reference stood.
  while (inline.length) {
    const last = inline[inline.length - 1];
    if (last?.k !== 'text' || last.text.trim()) break;
    inline.pop();
  }
  return { inline, shown: cards.slice(0, limit), hidden: cards.slice(limit) };
}

const WORDS = 28;
const plain = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** A short link: the author's name and the first words of the post; a title for an address. */
export function shortLabel(s: Target, name: (a: Author) => string, media: string): string | null {
  const { quote } = s;
  if (quote.state !== 'ok') return null;
  if (quote.address) return quote.address.title?.trim() || null;
  const words = plain(
    quote.segments.map((p) => (p.k === 'text' ? p.text : p.k === 'link' ? p.text : '')).join(''),
  );
  const cut = [...words];
  const body = cut.length > WORDS ? `${cut.slice(0, WORDS).join('').trimEnd()}…` : words || media;
  return `${name(quote.author)}: ${body}`;
}
