// Which references of a body become post cards, which stay words, and what a short link says (docs/design.md,
// Embedded posts). Pure: the views draw what this decides.
import type { Author, ReferenceSegment, Segment } from '../engine/protocol.ts';

/** A reference whose target the engine could name: a post card, a loading card or a truthful gone line. */
export type Target = ReferenceSegment & { readonly quote: NonNullable<ReferenceSegment['quote']> };
export const hasTarget = (s: Segment): s is Target => s.k === 'ref' && s.quote !== undefined;

/** Named posts drawn at once in one body; the rest wait behind "+N" (reading-order.ts). */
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
