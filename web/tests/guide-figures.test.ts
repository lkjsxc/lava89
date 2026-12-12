// @vitest-environment node
// The guide's pictures (shared/guide-figures.ts): every marker names a known figure, both languages place the same
// ones in the same strings, and every file a figure needs is in static/guide/ (made by `pnpm guide-media`).
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FIGURES, figureOf, figureSrc } from '../src/shared/guide-figures.ts';
import { en } from '../src/shared/strings-en.ts';
import { ja } from '../src/shared/strings-ja.ts';

const markers = (table: Record<string, string>): Record<string, string[]> =>
  Object.fromEntries(
    Object.entries(table)
      .map(([key, text]) => [key, text.split('\n\n').flatMap((b) => figureOf(b) ?? [])] as const)
      .filter(([, ids]) => ids.length),
  );
const root = new URL('../../static', import.meta.url).pathname;

describe('guide figures', () => {
  it('are placed alike in both languages, and only known ones', () => {
    const inEn = markers(en as Record<string, string>);
    expect(markers(ja as Record<string, string>)).toEqual(inEn);
    expect(inEn['docs.guide.workspace.b']).toEqual(['tiles-split']);
    for (const id of Object.values(inEn).flat()) expect(FIGURES[id], id).toBeDefined();
  });
  it('have every file they show, by language, theme and motion', () => {
    for (const id of Object.keys(FIGURES))
      for (const lang of ['en', 'ja'])
        for (const theme of ['light', 'dark'] as const)
          for (const still of [false, true])
            expect(existsSync(`${root}${figureSrc(id, lang, theme, still)}`), `${id} ${lang}`).toBe(
              true,
            );
  });
  it('need a marker on a block of its own', () => {
    expect(figureOf('[[figure:tiles-split]]')).toBe('tiles-split');
    expect(figureOf('see [[figure:tiles-split]]')).toBeUndefined();
  });
});
