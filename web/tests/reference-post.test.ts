import { describe, expect, it } from 'vitest';
import type { Author, Quote, ReferenceSegment, Segment } from '../src/engine/protocol.ts';
import {
  CARD_LIMIT,
  hasTarget,
  planReferences,
  shortLabel,
  standalone,
  type Target,
} from '../src/shared/reference-post.ts';

const author = { pubkey: 'p', name: 'Mika', npub: 'npub1x' } as Author;
const ok = (id: string, text = 'Morning walk by the river'): Quote => ({
  state: 'ok',
  id,
  author,
  at: 0,
  segments: text ? [{ k: 'text', text }] : [],
  media: [],
});
const ref = (id: string, quote?: Quote): ReferenceSegment => ({
  k: 'ref',
  bech32: `note1${id}`,
  text: 'Note',
  ...(quote ? { quote } : {}),
});
const text = (t: string): Segment => ({ k: 'text', text: t });
const name = (a: Author): string => a.name;

describe('standalone', () => {
  it('is true on its own line, at either edge, and false inside a sentence', () => {
    expect(standalone([ref('a')], 0)).toBe(true);
    expect(standalone([text('Look\n'), ref('a')], 1)).toBe(true);
    expect(standalone([text('Look \n '), ref('a'), text(' \nmore')], 1)).toBe(true);
    expect(standalone([text('see '), ref('a')], 1)).toBe(false);
    expect(standalone([ref('a'), text(' is good')], 0)).toBe(false);
    expect(standalone([text('a\n'), ref('a'), text(' and\nb')], 1)).toBe(false);
  });
});

describe('planReferences', () => {
  it('lifts a standalone reference out of the words and keeps an inline one as a link', () => {
    const list = [
      text('Read\n'),
      ref('a', ok('a')),
      text('\nand see '),
      ref('b', ok('b')),
      text(' too'),
    ];
    const plan = planReferences(list);
    expect(
      plan.inline.filter((s) => s.k === 'ref').map((s) => (s as ReferenceSegment).bech32),
    ).toEqual(['note1b']);
    expect(plan.shown.map((s) => s.quote.id)).toEqual(['a', 'b']);
  });

  it('bounds the cards and counts the rest', () => {
    const list = ['a', 'b', 'c', 'd', 'e'].flatMap((id) => [ref(id, ok(id)), text('\n')]);
    const plan = planReferences(list);
    expect(plan.shown).toHaveLength(CARD_LIMIT);
    expect(plan.hidden.map((s) => s.quote.id)).toEqual(['d', 'e']);
    expect(plan.inline).toEqual([]);
  });

  it('draws a post once, and never twice beside a quote card the note already has', () => {
    const list = [ref('a', ok('a')), text('\n'), ref('a', ok('a')), text('\n'), ref('b', ok('b'))];
    expect(planReferences(list).shown.map((s) => s.quote.id)).toEqual(['a', 'b']);
    expect(planReferences(list, new Set(['a'])).shown.map((s) => s.quote.id)).toEqual(['b']);
  });

  it('keeps an unresolved reference as its old words and unavailable ones as cards', () => {
    const gone: Quote = { state: 'missing', id: 'g' };
    const plan = planReferences([ref('u'), text('\n'), ref('g', gone)]);
    expect(plan.inline.map((s) => s.k)).toEqual(['ref']);
    expect(hasTarget(plan.inline[0] as Segment)).toBe(false);
    expect(plan.shown.map((s) => s.quote.state)).toEqual(['missing']);
  });
});

describe('shortLabel', () => {
  const target = (q: Quote): Target => ref('a', q) as Target;
  it('says the name and the first words, cut at a readable length', () => {
    expect(shortLabel(target(ok('a')), name, 'media')).toBe('Mika: Morning walk by the river');
    const long = shortLabel(target(ok('a', 'word '.repeat(30))), name, 'media') ?? '';
    expect(long.endsWith('…')).toBe(true);
    expect([...long].length).toBeLessThan(40);
  });
  it('names a picture-only post and falls back to the old words when nothing is known', () => {
    expect(shortLabel(target(ok('a', '')), name, 'Picture')).toBe('Mika: Picture');
    expect(shortLabel(target({ state: 'loading', id: 'a' }), name, 'Picture')).toBeNull();
  });
});
