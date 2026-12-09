// How Japanese is written across the interface tables (docs/design.md, Language).
import { expect, it } from 'vitest';
import { ja } from '../src/shared/strings-ja.ts';

// One way throughout (words audit, 2026-12-09; most strings already did it): a placeholder runs straight into the
// Japanese after it, 「{name}をミュート」, 「{n}件」.
it('Japanese has no space between a placeholder and the Japanese after it', () => {
  const spaced = Object.entries(ja)
    .filter(([, text]) => /\{\w+\} +[぀-ヿ㐀-鿿　-〿＀-￯]/.test(text))
    .map(([key]) => key);
  expect(spaced).toEqual([]);
});
