import { afterEach, expect, it, vi } from 'vitest';
import { type Key, setLang, t } from '../src/shared/i18n.ts';
import { fromOldFilter, parseSearch, setTerm } from '../src/shared/search-query.ts';
import { type BarState, mountFeedBar } from '../src/views/feed-bar.ts';
import { feedQuery } from '../src/views/feed-query.ts';
import { setEdge } from '../src/views/search-panel.ts';
import { chipWords, editPiece, noticeOf, type People } from '../src/views/search-words.ts';
import { person, setup } from './wishes-support.ts';

afterEach(() => {
  setLang('en');
  localStorage.clear();
  document.body.replaceChildren();
});

const said = (line: string): string[] =>
  parseSearch(line).terms.flatMap((term) => {
    const words = chipWords(term);
    return words ? [t(words.key, { v: words.values.join('|') })] : [];
  });

it('has words for every key, value and exclusion in both languages', () => {
  const line = ['from:me', 'to:me', 'tag:cat', 'is:post,reply,repost,article']
    .concat('has:image,video,media,link', 'lang:ja', 'since:2026-12-28', 'until:7d')
    .flatMap((x) => [x, `-${x}`])
    .join(' ');
  for (const lang of ['en', 'ja'] as const) {
    setLang(lang);
    const all = said(`${line} -word since:24h plain "a phrase"`);
    expect(all).toHaveLength(18);
    expect(all.join()).not.toMatch(/undefined|search\./);
  }
  expect(said('since:2026-12 has:image,video -is:reply -猫')).toEqual([
    '2026/12以降',
    '画像|動画あり',
    '返信を除く',
    '「猫」を除く',
  ]);
});

it('edits one piece and leaves every other character as typed', () => {
  const line = '猫  －from:aoi　"a  b" has:image';
  const at = parseSearch(line).terms.find((x) => x.key === 'from')!.at;
  expect(editPiece(line, at, 'only')).toBe('猫  from:aoi　"a  b" has:image');
  expect(editPiece(line, at, 'not')).toBe('猫  -from:aoi　"a  b" has:image');
  expect(editPiece(line, at, 'any')).toBe('猫  "a  b" has:image');
  expect(editPiece('cat has:image', [4, 13], 'any')).toBe('cat');
  expect(editPiece('cat', [0, 3], 'any')).toBe('');
  expect(setEdge('a since:7d b since:2026 -since:2025', 'since', '24h')).toBe(
    'a b -since:2025 since:24h',
  );
});

it('says one thing at a time, and nothing about the piece being typed', () => {
  const notice = (line: string, people: People = [], caret: number | null = null) =>
    noticeOf(line, parseSearch(line), people, caret);
  expect(notice('form:aoi', [], 8)).toBeNull();
  expect(notice('form:aoi')?.fix?.line).toBe('from:aoi');
  expect(notice('-form:aoi x')?.fix?.line).toBe('-from:aoi x');
  expect(notice('has:sound cat')?.text).toContain('image, video, media, link');
  expect(notice('from:')).toBeNull();
  const nobody = { key: 'from', value: 'x', authors: [], count: 0 } as const;
  const known = { key: 'from', value: 'alice', authors: [person], count: 1 } as const;
  const nothing = t('search.nobodyNothing' as Key, { name: 'x' });
  expect(notice('from:x', [nobody])?.text).toBe(nothing);
  // The other person still gives notes, and leaving out nobody hides nothing.
  expect(notice('from:x,alice', [nobody, known])?.text).toBe(t('search.nobody', { name: 'x' }));
  expect(notice('cat -from:x', [nobody])?.text).toBe(t('search.nobody', { name: 'x' }));
  expect(notice('-cat')?.text).toBe(t('search.newestOnly'));
  expect(notice('cat -has:image')).toBeNull();
});

it('moves old controls into the line once and asks with the whole line', () => {
  const x = setup();
  const slot = document.createElement('div');
  x.el.append(slot);
  const state: BarState = {
    text: 'cat',
    filter: { open: true, replies: false, media: 'none', people: ['alice'], start: '2026-01-02' },
  };
  const save = vi.fn();
  const off = mountFeedBar({
    kind: 'search',
    el: x.el,
    slot,
    state,
    env: x.env,
    save,
    reopen() {},
  });
  const line = 'cat from:alice since:2026-01-02 -is:reply -has:media';
  expect(state).toEqual({ text: line, filter: undefined });
  expect(slot.querySelector<HTMLInputElement>('input[type=search]')!.value).toBe(line);
  expect(save).toHaveBeenCalledOnce();
  const query = feedQuery('search', '', state, x.engine);
  expect(query.text).toBeUndefined();
  expect(query.terms?.map((term) => `${term.not ? '-' : ''}${term.key}`)).toEqual([
    'text',
    'from',
    'since',
    '-is',
    '-has',
  ]);
  off();
});

it('keeps a choice out of a phrase whose quote is still open', () => {
  const x = setup();
  const slot = document.createElement('div');
  x.el.append(slot);
  const state: BarState = { text: '"blue sky', filter: { open: true } };
  const bar = { kind: 'search', el: x.el, slot, state, env: x.env, save() {}, reopen() {} };
  const off = mountFeedBar(bar);
  const image = [...slot.querySelectorAll<HTMLButtonElement>('.schoices button')].find(
    (button) => button.textContent === t('search.has.image' as Key),
  )!;
  image.click();
  const asked = () =>
    feedQuery('search', '', state, x.engine).terms?.map(({ key, values, not }) => [
      `${not ? '-' : ''}${key}`,
      ...values,
    ]);
  expect(asked()).toEqual([
    ['text', 'blue sky'],
    ['has', 'image'],
  ]);
  expect(image.className).toBe('chip on');
  image.click();
  expect(asked()?.[1]).toEqual(['-has', 'image']);
  off();
  // An older tab's controls are written after the text it kept, so they need the same care.
  const old = fromOldFilter('"blue sky', { people: ['alice'], replies: false });
  expect(parseSearch(old).terms.map((term) => term.key)).toEqual(['text', 'from', 'is']);
  // A backslash at the end must not swallow the quote that closes the phrase.
  for (const line of ['"blue sky\\', '"blue sky\\\\', 'cat "', 'from:"two words'])
    expect(parseSearch(setTerm(line, 'lang', 'ja', 'only')).terms.at(-1)?.key).toBe('lang');
});
