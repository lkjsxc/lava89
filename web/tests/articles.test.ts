// NIP-23 writing helpers (docs/articles.md): Markdown marks on a selection, list typing, drafts and topics.
import { describe, expect, it } from 'vitest';
import { opening } from '../src/views/article-blocks.ts';
import { contentOf, newDraft, topicsOf } from '../src/views/write-store.ts';
import {
  code,
  cycleHeading,
  enterInList,
  indentList,
  insertBlock,
  link,
  prefixLines,
  table,
  typedWrap,
  wrap,
} from '../src/views/write-text.ts';

const at = (value: string, start: number, end = start) => ({ value, start, end });

describe('formatting a selection', () => {
  it('wraps and unwraps bold', () => {
    const on = wrap(at('a word here', 2, 6), '**');
    expect(on).toEqual({ value: 'a **word** here', start: 4, end: 8 });
    expect(wrap(on, '**')).toEqual({ value: 'a word here', start: 2, end: 6 });
  });
  it('puts an empty pair around the caret', () => {
    expect(wrap(at('ab', 1), '*')).toEqual({ value: 'a**b', start: 2, end: 2 });
  });
  it('prefixes every touched line and takes the prefix off again', () => {
    const quoted = prefixLines(at('one\ntwo', 0, 7), '> ');
    expect(quoted.value).toBe('> one\n> two');
    expect(prefixLines(quoted, '> ').value).toBe('one\ntwo');
  });
  it('numbers a list and replaces another block mark', () => {
    expect(prefixLines(at('- a\n- b', 0, 7), '1. ').value).toBe('1. a\n2. b');
    expect(prefixLines(at('# title', 3), '## ').value).toBe('## title');
  });
  it('makes a link of the words, or of a selected address', () => {
    expect(link(at('see this', 4, 8), 'text').value).toBe('see [this]()');
    const url = link(at('https://a.example', 0, 17), 'text');
    expect(url.value).toBe('[text](https://a.example)');
    expect(url.value.slice(url.start, url.end)).toBe('text');
  });
  it('puts a block on lines of its own', () => {
    expect(insertBlock(at('para', 4), '---').value).toBe('para\n\n---');
    expect(insertBlock(at('a\n\nb', 1), '---').value).toBe('a\n\n---\n\nb');
  });
});

describe('typing in lists', () => {
  it('continues bullets, numbers and tasks', () => {
    expect(enterInList(at('- one', 5))?.value).toBe('- one\n- ');
    expect(enterInList(at('9. nine', 7))?.value).toBe('9. nine\n10. ');
    expect(enterInList(at('- [x] done', 10))?.value).toBe('- [x] done\n- [ ] ');
  });
  it('ends the list on an empty item and leaves other lines alone', () => {
    expect(enterInList(at('- one\n- ', 8))).toEqual({ value: '- one\n', start: 6, end: 6 });
    expect(enterInList(at('plain', 5))).toBeUndefined();
  });
  it('indents list lines only', () => {
    expect(indentList(at('- a', 3), false)?.value).toBe('  - a');
    expect(indentList(at('  - a', 5), true)?.value).toBe('- a');
    expect(indentList(at('text', 2), false)).toBeUndefined();
  });
});

describe('drafts', () => {
  it('reads topics as tags', () => {
    expect(topicsOf('#nostr, writing nostr、日本語')).toEqual(['nostr', 'writing', '日本語']);
  });
  it('makes a readable, stable identifier', () => {
    const d = newDraft('pk');
    expect(d.identifier).toMatch(/^\d{8}-[a-z2-9]{4}$/);
    expect(contentOf({ ...d, body: 'x' })).not.toBe(contentOf(d));
  });
  it('takes the opening of the first paragraph for a card', () => {
    expect(
      opening([
        { k: 'heading', level: 2, inline: [{ k: 'text', text: 'Head' }] },
        { k: 'paragraph', inline: [{ k: 'text', text: 'First  words\nhere' }] },
      ]),
    ).toBe('First words here');
  });
});

describe('extended Markdown editing', () => {
  it('cycles the heading without replacing its text', () => {
    const first = cycleHeading(at('title', 3));
    expect(first.value).toBe('## title');
    const third = cycleHeading(first);
    expect(third.value).toBe('### title');
    expect(cycleHeading(third)).toEqual(at('title', 3));
  });
  it('inserts a fence only for empty lines or multiline selections', () => {
    expect(code(at('abc', 1)).value).toBe('a``bc');
    expect(code(at('', 0)).value).toBe('```\n\n```');
    expect(code(at('a\nb', 0, 3)).value).toBe('```\na\nb\n```');
  });
  it('puts the caret in the first table cell and wraps only selections', () => {
    expect(table(at('', 0))).toEqual(at('|  |  |\n| --- | --- |\n|  |  |', 2));
    expect(typedWrap(at('abc', 1), '[')).toBeUndefined();
    expect(typedWrap(at('abc', 0, 3), '[')).toEqual(at('[abc]', 1, 4));
    expect(typedWrap(at('abc', 0, 3), '~')).toEqual(at('~~abc~~', 2, 5));
  });
});
