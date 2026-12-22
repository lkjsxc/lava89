import { expect, it } from 'vitest';
import { EMOJI_ROWS, type EmojiRow } from '../src/engine/protocol.ts';
import { setLang } from '../src/shared/i18n.ts';
import { emojiSections } from '../src/views/emoji-sections.ts';

const rows = (n: number): EmojiRow[] =>
  Array.from({ length: n }, (_, i) => ({
    kind: 'emoji',
    key: `emoji:30030:a:s:e${i}:h`,
    code: `e${i}`,
    url: `https://images.test/${i}.png`,
    source: '30030:a:s',
    set: 'Big set',
  })) as unknown as EmojiRow[];

it('shows a large list whole and says nothing about a bound below it', () => {
  setLang('en');
  const sections = emojiSections(rows(1000), undefined, [], '');
  expect(sections.find((s) => s.label === 'Big set')?.items).toHaveLength(1000);
  expect(sections.some((s) => s.id === 'custom:bound')).toBe(false);
});

it('says plainly when the list reaches the engine bound, in the tab and in search', () => {
  setLang('en');
  const full = rows(EMOJI_ROWS);
  const tab = emojiSections(full, undefined, [], '');
  const at = tab.findIndex((s) => s.id === 'custom:bound');
  expect(tab[at - 1]?.label).toBe('Big set');
  expect(tab[at]?.note).toBe(
    'Only your first 4,096 custom emoji fit here, and search looks through these.',
  );
  for (const customFirst of [true, false]) {
    const found = emojiSections(full, undefined, [], 'e1', customFirst).map((s) => s.id);
    expect(found.indexOf('custom:bound')).toBe(found.indexOf('found:custom') + 1);
  }
  setLang('ja');
  expect(emojiSections(full, undefined, [], '').find((s) => s.id === 'custom:bound')?.note).toBe(
    'ここに入るのはカスタム絵文字の最初の 4,096個までです。検索もこの中から探します。',
  );
});

it('names no fixed account count when the device account budget is full', async () => {
  const { t } = await import('../src/shared/i18n.ts');
  for (const lang of ['en', 'ja'] as const) {
    setLang(lang);
    // The engine admits accounts by a byte budget (docs/account-budget.md), not by a count.
    expect(t('account.fail.full')).not.toMatch(/\d/);
  }
});
