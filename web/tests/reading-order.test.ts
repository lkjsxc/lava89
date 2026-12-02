import { describe, expect, it } from 'vitest';
import type { Author, Quote, ReferenceSegment, Segment } from '../src/engine/protocol.ts';
import { type Piece, planFlow } from '../src/shared/reading-order.ts';
import { CARD_LIMIT, hasTarget } from '../src/shared/reference-post.ts';

const author = { pubkey: 'p', name: 'Mika', npub: 'npub1x' } as Author;
const ok = (id: string, place?: number): Quote => ({
  state: 'ok',
  id,
  author,
  at: 0,
  segments: [{ k: 'text', text: `Post ${id}` }],
  media: [],
  ...(place === undefined ? {} : { place }),
});
const ref = (id: string, quote?: Quote): ReferenceSegment => ({
  k: 'ref',
  bech32: `note1${id}`,
  text: `note1${id}`,
  ...(quote ? { quote } : {}),
});
const text = (t: string): Segment => ({ k: 'text', text: t });
/** The flow as short words: text as itself, a reference as @id, a card as [id]. */
const read = (pieces: readonly Piece[]): string[] =>
  pieces.map((p) =>
    p.k === 'words'
      ? p.segments
          .map((s) => (s.k === 'text' ? s.text : s.k === 'ref' ? `@${s.bech32}` : s.k))
          .join('')
      : p.k === 'quote'
        ? `[${p.quote.id}]`
        : `[${p.target.quote.id}]`,
  );

describe('planFlow: quotes written in the text', () => {
  it('draws each quote where it was written, between its paragraphs, with no copy at the end', () => {
    // "Intro\n<A>\nMiddle\n\n<B>\nEnd": the engine lifted both lines out of the words and gave each its place.
    const list = [text('Intro\n'), text('\nMiddle\n\n'), text('\nEnd')];
    const flow = planFlow(list, [ok('a', 1), ok('b', 2)]);
    expect(read(flow.pieces)).toEqual(['Intro', '[a]', 'Middle', '[b]', 'End']);
  });

  it('puts a quote written inside a sentence after the end of that line, keeping the link in the words', () => {
    const list = [text('See '), ref('b'), text(' — so true.\nNext line'), text('')];
    const flow = planFlow(list, [ok('b', 2)]);
    expect(read(flow.pieces)).toEqual(['See @note1b — so true.', '[b]', 'Next line']);
  });

  it('keeps a missing quote at its place and a tag-only quote after the words', () => {
    const missing: Quote = { state: 'missing', id: 'm', place: 1 };
    const flow = planFlow([text('One\n'), text('\nTwo')], [missing, ok('t')]);
    expect(read(flow.pieces)).toEqual(['One', '[m]', 'Two', '[t]']);
  });

  it('mixes two placed quotes, a missing one and a tag-only one in reading order', () => {
    const list = [text('A\n'), text('\nB says '), ref('c'), text(' here\nC\n'), text('\nD')];
    const quotes = [
      ok('x', 1),
      ok('c', 3),
      { state: 'missing', id: 'm', place: 4 } as Quote,
      ok('t'),
    ];
    expect(read(planFlow(list, quotes).pieces)).toEqual([
      'A',
      '[x]',
      'B says @note1c here',
      '[c]',
      'C',
      '[m]',
      'D',
      '[t]',
    ]);
  });

  it('holds a place past the end at the end, and a quote alone as the only piece', () => {
    expect(read(planFlow([text('Hi')], [ok('a', 9)]).pieces)).toEqual(['Hi', '[a]']);
    expect(read(planFlow([], [ok('a', 0)]).pieces)).toEqual(['[a]']);
  });
});

describe('planFlow: posts named in the words', () => {
  it('lifts a standalone reference into a card in place and keeps an inline one as a link', () => {
    const list = [
      text('Read\n'),
      ref('a', ok('a')),
      text('\nand see '),
      ref('b', ok('b')),
      text(' too'),
    ];
    expect(read(planFlow(list).pieces)).toEqual(['Read', '[a]', 'and see @note1b too', '[b]']);
  });

  it('bounds the cards and counts the rest', () => {
    const list = ['a', 'b', 'c', 'd', 'e'].flatMap((id) => [ref(id, ok(id)), text('\n')]);
    const flow = planFlow(list);
    expect(flow.pieces.filter((p) => p.k !== 'words')).toHaveLength(CARD_LIMIT);
    expect(flow.hidden.map((s) => s.quote.id)).toEqual(['d', 'e']);
    expect(flow.pieces.some((p) => p.k === 'words')).toBe(false);
  });

  it('draws a post once, and never again beside a quote card the note already has', () => {
    const list = [ref('a', ok('a')), text('\n'), ref('a', ok('a')), text('\n'), ref('b', ok('b'))];
    expect(read(planFlow(list).pieces)).toEqual(['[a]', '[b]']);
    expect(read(planFlow(list, [ok('a')]).pieces)).toEqual(['[b]', '[a]']);
  });

  it('keeps an unresolved reference as its words and an unavailable one as a card', () => {
    const gone: Quote = { state: 'missing', id: 'g' };
    const flow = planFlow([ref('u'), text('\n'), ref('g', gone)]);
    const [words, card] = flow.pieces;
    expect(words?.k === 'words' && words.segments.map((s) => s.k)).toEqual(['ref']);
    expect(words?.k === 'words' && hasTarget(words.segments[0] as Segment)).toBe(false);
    expect(card?.k === 'ref' && card.target.quote.state).toBe('missing');
  });
});
