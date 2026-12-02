import { describe, expect, it } from 'vitest';
import type { Author, Quote, ReferenceSegment, Segment } from '../src/engine/protocol.ts';
import { shortLabel, standalone, type Target } from '../src/shared/reference-post.ts';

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
