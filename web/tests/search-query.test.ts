import { describe, expect, it } from 'vitest';
import {
  completeAt,
  fromOldFilter,
  type Key,
  parseSearch,
  searchFields,
  setTerm,
} from '../src/shared/search-query.ts';

const now = new Date(2026, 11, 28, 12, 34, 56);
const fields = (line: string) => searchFields(parseSearch(line), now).terms;
const summary = (line: string) => {
  const { terms, problems, askable } = parseSearch(line);
  return [
    terms.map((t) => `${(t.not ? '-' : '') + t.key}:${t.values.join('|')}`),
    problems.map((p) => p.kind),
    askable,
  ];
};

describe('query grammar', () => {
  it.each([
    ['sky "blue moon" -"red sky"', ['text:sky', 'text:blue moon', '-text:red sky'], [], true],
    ['“blue moon“', ['text:blue moon'], [], true],
    ['”blue moon”', ['text:blue moon'], [], true],
    ['„blue moon„', ['text:blue moon'], [], true],
    ['＂青い 月＂', ['text:青い 月'], [], true],
    ['from:“two words”', ['from:two words'], [], true],
    ['-„blue moon“', ['-text:blue moon'], [], false],
    ['－FROM：Bob　-has:image', ['-from:Bob', '-has:image'], [], false],
    ['＃猫 #Cat TAG：Dog，bird', ['tag:猫', 'tag:cat', 'tag:dog|bird'], [], true],
    ['to:"Blue Bird",@bob is:POST,reply', ['to:Blue Bird|bob', 'is:post|reply'], [], true],
    ['lang:ja has:media -word', ['lang:ja', 'has:media', '-text:word'], [], false],
    ['https://example.org 12:30', ['text:https://example.org', 'text:12:30'], [], true],
    ['form:me', ['text:form:me'], ['unknown-key'], true],
    ['from: HAS： -to:', [], [], false],
    ['"blue sky', ['text:blue sky'], ['open-quote'], true],
    ['has:gif to:follows is:retweet lang:English', [], Array(4).fill('bad-value'), false],
    ['until:2026-02-29 since:2026-13', [], ['bad-value', 'bad-value'], false],
    ['since:2024-02-29 until:2026', ['since:2024-02-29', 'until:2026'], [], true],
  ] as const)('%s', (line, terms, problems, askable) => {
    expect(summary(line)).toEqual([terms, problems, askable]);
  });
  it('keeps offsets in the original field and reports actionable data', () => {
    const line = '😺　-form:Bob has:gif "blue sky"';
    const { terms, problems } = parseSearch(line);
    expect(problems[0]).toMatchObject({ at: [3, 12], key: 'form', near: 'from' });
    expect(problems[1]?.allowed).toEqual(['image', 'video', 'media', 'link']);
    expect(terms.map((t) => line.slice(...t.at))).toEqual(['😺', '-form:Bob', '"blue sky"']);
    expect(terms[2]?.phrase).toBe(true);
  });
  it('passes both exclusions as structured terms and keeps the entire positive phrase', () => {
    expect(fields('-from:bob -has:image "blue sky"')).toEqual([
      { key: 'from', values: ['bob'], not: true },
      { key: 'has', values: ['image'], not: true },
      { key: 'text', values: ['blue sky'], not: false },
    ]);
  });
});

describe('editing', () => {
  it.each([
    ['from', 'a "quoted" name'],
    ['from', 'a “quoted” name'],
    ['to', 'two, people'],
    ['text', '-from:bob'],
    ['text', '#cat'],
    ['text', 'a phrase'],
    ['tag', '猫'],
    ['is', 'reply'],
    ['lang', 'ja'],
    ['has', 'video'],
    ['since', '7d'],
    ['until', '24h'],
  ] as [Key, string][])('round-trips %s %s', (key, value) => {
    const line = 'a  ＃犬　"Untouched Words"';
    const added = setTerm(line, key, value, 'only');
    expect(parseSearch(added).terms.at(-1)).toMatchObject({ key, values: [value], not: false });
    const negated = setTerm(added, key, value, 'not');
    expect(parseSearch(negated).terms.at(-1)).toMatchObject({ key, values: [value], not: true });
    expect(setTerm(negated, key, value, 'any')).toBe(line);
  });
  it('changes just one piece even in a comma list', () => {
    const line = 'a  HAS：image，video　"雪  空"';
    expect(setTerm(line, 'has', 'image', 'not')).toBe('a  HAS：video -has:image　"雪  空"');
    expect(setTerm(line, 'has', 'video', 'any')).toBe('a  HAS：image　"雪  空"');
    expect(setTerm('-＃猫   dog', 'tag', '猫', 'only')).toBe('＃猫   dog');
  });
  it('keeps smart quotes and original offsets while inserting plain quotes', () => {
    const line = '😺　from:“two words”  ＂青い 月＂';
    const { terms } = parseSearch(line);
    expect(terms[1]).toMatchObject({ at: [3, 19], phrase: true });
    expect(completeAt(line, 19)).toMatchObject({ at: [3, 19], typed: 'two words' });
    expect(setTerm(line, 'from', 'two words', 'not')).toBe('😺　-from:“two words”  ＂青い 月＂');
    expect(setTerm(line, 'to', 'Blue Bird', 'only')).toBe(`${line} to:"Blue Bird"`);
  });
  it('completes a key or quoted value under the caret', () => {
    expect(completeAt('a  -fr', 6)).toEqual({ at: [3, 6], key: null, typed: 'fr', not: true });
    expect(completeAt('－to："Blue Bird" x', 8)).toEqual({
      at: [0, 15],
      key: 'to',
      typed: 'Blu',
      not: true,
    });
    expect(completeAt('from:', 5)).toMatchObject({ key: 'from', typed: '' });
    expect(completeAt('https://example.com', 10)).toBeNull();
    expect(completeAt('cat  ', 5)).toBeNull();
  });
});

it('uses whole local calendar periods and rolling hours', () => {
  expect(
    fields('since:2026 until:2026-02 -since:7d until:24h')?.map((t) => Number(t.values[0])),
  ).toEqual([
    new Date(2026, 0, 1).getTime(),
    new Date(2026, 2, 1).getTime() - 1,
    new Date(2026, 11, 21).getTime(),
    now.getTime() - 86400000,
  ]);
});

it('carries old switches and exact seconds into the line once', () => {
  const line = fromOldFilter('雪', {
    people: ['Blue Bird', 'Bob'],
    replies: false,
    reposts: false,
    start: 123456,
    end: 456789,
    media: 'none',
  });
  expect(summary(line)[0]).toEqual([
    'text:雪',
    'from:Blue Bird',
    'from:Bob',
    'since:@123456',
    'until:@456789',
    '-is:reply',
    '-is:repost',
    '-has:media',
  ]);
  expect(
    fields(line)
      ?.slice(3, 5)
      .map((t) => t.values),
  ).toEqual([['123456000'], ['456789999']]);
  expect(fromOldFilter('', { dates: { start: '2026-01-01' }, media: 'only' })).toBe(
    'since:2026-01-01 has:media',
  );
});

it('runs the typed exclusions through the mock query and reports resolution', async () => {
  const { SELF, byHandle } = await import('../src/engine/mock/people.ts');
  const { createWorld } = await import('../src/engine/mock/world.ts');
  const { select } = await import('../src/engine/mock/query.ts');
  const { searchEvidence } = await import('../src/engine/mock/search-terms.ts');
  const world = createWorld(now.getTime());
  world.notes.splice(0);
  world.byId.clear();
  const other = byHandle('mio');
  const me = SELF.author.pubkey;
  const first = world.arrive(SELF, 'sky #blue', now.getTime());
  const second = world.arrive(other, 'blue sky #blue', now.getTime() - 1000);
  const query = (line: string) => ({ source: 'search' as const, account: me, terms: fields(line) });
  const results = (line: string) => select(world, query(line), me).map((row) => row.key);
  expect(results('-from:mio #blue')).toEqual([first.id]);
  expect(results('-from:me -has:image')).toEqual([second.id]);
  expect(results('from:unknownperson')).toEqual([]);
  expect(searchEvidence(world, query('-from:mio to:me')).searchPeople).toMatchObject([
    { key: 'from', value: 'mio', count: 1, authors: [{ pubkey: other.author.pubkey }] },
    { key: 'to', value: 'me', count: 1, authors: [{ pubkey: me }] },
  ]);
});

it('separates ordinary, scoped and opposite searches in snapshot capture and replay', async () => {
  const { harness, note } = await import('./public-snapshots-support.ts');
  const { PUBLIC_SNAPSHOT_FLUSH_MS } = await import('../src/engine/public-snapshots.ts');
  const { vi } = await import('vitest');
  vi.useFakeTimers();
  localStorage.clear();
  const query = { source: 'search' as const, terms: fields('-has:image') };
  try {
    const first = harness();
    first.open(query);
    first.emit({ t: 'cache.policy', sub: 'one', allow: true });
    first.rows([note()]);
    await vi.advanceTimersByTimeAsync(PUBLIC_SNAPSHOT_FLUSH_MS + 1);
    first.transport.close();
    const scoped = harness();
    scoped.transport.post({ t: 'open', sub: 'one', query });
    scoped.transport.post({ t: 'window', sub: 'one', anchor: { at: 500 }, before: 0, after: 60 });
    await vi.advanceTimersByTimeAsync(0);
    expect(scoped.messages).toHaveLength(0);
    scoped.emit({ t: 'cache.policy', sub: 'one', allow: true });
    scoped.rows([{ ...note(), readingAt: 500 }]);
    await vi.advanceTimersByTimeAsync(PUBLIC_SNAPSHOT_FLUSH_MS + 1);
    scoped.transport.close();
    const opposite = harness();
    opposite.open({ ...query, terms: fields('has:image') });
    await vi.advanceTimersByTimeAsync(0);
    expect(opposite.messages).toHaveLength(0);
    opposite.transport.close();
    const replay = harness();
    replay.open(query);
    await vi.advanceTimersByTimeAsync(0);
    expect(replay.messages.find((m) => m.t === 'rows')).toMatchObject({ rows: [note()] });
    replay.transport.close();
  } finally {
    vi.useRealTimers();
    localStorage.clear();
  }
});
