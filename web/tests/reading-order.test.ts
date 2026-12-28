import { describe, expect, it } from 'vitest';
import type { Author, Quote, ReferenceSegment, Segment } from '../src/engine/protocol.ts';
import { type Piece, planFlow, wordsBeside } from '../src/shared/reading-order.ts';
import { hasTarget } from '../src/shared/reference-post.ts';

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

  it('stands a quote written inside a sentence where it was written, with no link beside it', () => {
    const list = [text('See '), ref('b'), text(' — so true.\nNext line'), text('')];
    const flow = planFlow(list, [ok('b', 2)]);
    expect(read(flow.pieces)).toEqual(['See', '[b]', '— so true.\nNext line']);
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
      'B says',
      '[c]',
      'here\nC',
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
  it('draws a card in place of a reference, alone on its line or inside a sentence', () => {
    const list = [
      text('Read\n'),
      ref('a', ok('a')),
      text('\nand see '),
      ref('b', ok('b')),
      text(' too'),
    ];
    expect(read(planFlow(list).pieces)).toEqual(['Read', '[a]', 'and see', '[b]', 'too']);
  });

  it('keeps every card in reading order', () => {
    const ids = Array.from({ length: 60 }, (_, i) => String(i));
    const list = ids.flatMap((id) => [ref(id, ok(id)), text('\n')]);
    const flow = planFlow(list);
    expect(read(flow.pieces)).toEqual(ids.map((id) => `[${id}]`));
    expect(flow.pieces.some((p) => p.k === 'words')).toBe(false);
  });

  it('draws a post once, and never again beside a quote card the note already has', () => {
    const list = [ref('a', ok('a')), text('\n'), ref('a', ok('a')), text('\n'), ref('b', ok('b'))];
    expect(read(planFlow(list).pieces)).toEqual(['[a]', '[b]']);
    expect(read(planFlow(list, [ok('a')]).pieces)).toEqual(['[a]', '[b]']);
  });

  it('keeps an unresolved reference as its words and an unavailable one as a card', () => {
    const gone: Quote = { state: 'missing', id: 'g' };
    const flow = planFlow([ref('u'), text('\n'), ref('g', gone)]);
    const [words, card] = flow.pieces;
    expect(words?.k === 'words' && words.segments.map((s) => s.k)).toEqual(['ref']);
    expect(words?.k === 'words' && hasTarget(words.segments[0] as Segment)).toBe(false);
    expect(card?.k === 'ref' && card.target.quote.state).toBe('missing');
  });

  it('lifts a link that ends its line, with the marks and brackets left there kept or closed', () => {
    const end = (before: string, after: string): string[] =>
      read(planFlow([text(before), ref('a', ok('a')), text(after)]).pieces);
    expect(end('So true ', '')).toEqual(['So true', '[a]']);
    expect(end('So true ', '。\nNext')).toEqual(['So true。', '[a]', 'Next']);
    expect(end('So true (', ')\nNext')).toEqual(['So true', '[a]', 'Next']);
    expect(
      read(planFlow([text('Both '), ref('a', ok('a')), text(' '), ref('b', ok('b'))]).pieces),
    ).toEqual(['Both', '[a]', '[b]']);
  });

  it('keeps the link only when no card is drawn: a post named again inside a sentence is not said twice', () => {
    expect(read(planFlow([text('See '), ref('u')]).pieces)).toEqual(['See @note1u']);
    const list = [ref('a', ok('a')), text('\nand '), ref('a', ok('a')), text(' again')];
    expect(read(planFlow(list).pieces)).toEqual(['[a]', 'and … again']);
  });

  it('keeps a string written without nostr: whole, beside its own line and before a card', () => {
    const plain: Segment = { k: 'ref', bech32: 'nevent1x', text: 'nevent1x', written: true };
    expect(planFlow([text('An address:\n'), plain]).pieces).toEqual([
      { k: 'words', segments: [text('An address:\n'), plain] },
    ]);
    const quoted = { ...ok('a'), place: 1 };
    expect(planFlow([plain], [quoted]).pieces).toEqual([
      { k: 'words', segments: [plain] },
      { k: 'quote', quote: quoted },
    ]);
  });

  it('keeps a profile named inside a sentence as a word of it', () => {
    const who: Quote = {
      ...ok('p'),
      address: { bech32: 'naddr1p', kind: 'profile', coordinate: '0:p' },
    };
    const list = [text('Ask '), ref('p', who), text(' about it')];
    expect(read(planFlow(list).pieces)).toEqual(['Ask @note1p about it', '[p]']);
  });
});

describe('wordsBeside', () => {
  it('drops a link whose card is under the words, inside a sentence too, and the blank lines at the end', () => {
    const all = (): boolean => true;
    expect(wordsBeside([text('Look '), ref('a')], all)).toEqual([text('Look')]);
    expect(wordsBeside([ref('a')], all)).toEqual([]);
    const mid = [text('See '), ref('a'), text(' too')];
    expect(wordsBeside(mid, all)).toEqual([text('See '), text('…'), text(' too')]);
    expect(wordsBeside([text('Two lines\nhere.\n\n\n')], all)).toEqual([text('Two lines\nhere.')]);
    const other = [text('Look '), ref('a')];
    expect(wordsBeside(other, () => false)).toEqual(other);
  });
});
