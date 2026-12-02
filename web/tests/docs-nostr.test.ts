import { describe, expect, it } from 'vitest';
import { type Key, setLang, t } from '../src/shared/i18n.ts';
import { en } from '../src/shared/strings-en.ts';
import { ja } from '../src/shared/strings-ja.ts';
import { DOC_PAGES, DOC_TREE, NOSTR_PARTS, prose } from '../src/views/docs.ts';

const chapter = DOC_PAGES.filter((p) => p.id.startsWith('nostr-'));
describe('the Nostr chapter of the docs', () => {
  it('has one part per id, listed in the contents under its own group', () => {
    expect(chapter.map((p) => p.id)).toEqual(NOSTR_PARTS.map((id) => `nostr-${id}`));
    const group = DOC_TREE.find((g) => g.title === 'docs.g.nostr');
    expect(group?.pages.map((p) => p.id)).toEqual(chapter.map((p) => p.id));
  });
  it('is written in both locales with the same section ids and the same shape', () => {
    const shape = (lang: 'en' | 'ja', key: Key) => {
      setLang(lang);
      return prose(t(key)).map(
        (el) => `${el.tagName}${el.tagName === 'UL' ? el.children.length : ''}`,
      );
    };
    for (const p of chapter) {
      for (const key of [p.title, ...(p.body?.({} as never) ?? [])]) {
        expect(en[key].length, `${key} en`).toBeGreaterThan(0);
        expect(ja[key].length, `${key} ja`).toBeGreaterThan(0);
        expect(shape('ja', key), key).toEqual(shape('en', key));
      }
    }
    setLang('en');
  });
});
