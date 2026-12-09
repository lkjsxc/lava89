import { describe, expect, it } from 'vitest';
import { GUIDE_PARTS, settingsReference } from '../src/shared/guide-parts.ts';
import { type Key, setLang, t } from '../src/shared/i18n.ts';
import { SETTINGS_SCHEMA } from '../src/shared/settings.ts';
import { en } from '../src/shared/strings-en.ts';
import { ja } from '../src/shared/strings-ja.ts';
import { DOC_PAGES, DOC_TREE, prose } from '../src/views/docs.ts';
import { VIEWS } from '../src/views/registry.ts';

const words = en as Record<string, string>;
const guide = (lang: 'en' | 'ja'): string =>
  GUIDE_PARTS.map(
    (p) => (lang === 'en' ? words : (ja as Record<string, string>))[`docs.guide.${p}.b`],
  ).join('\n');

describe('the guide to every feature', () => {
  it('has one Docs page per part, then every setting, under its own group', () => {
    const group = DOC_TREE.find((g) => g.title === 'docs.g.guide');
    expect(group?.pages.map((p) => p.id)).toEqual([
      ...GUIDE_PARTS.map((id) => `guide-${id}`),
      'guide-every-setting',
    ]);
    expect(DOC_PAGES.filter((p) => p.id.startsWith('guide-'))).toHaveLength(GUIDE_PARTS.length + 1);
  });

  it('is written in both locales with the same shape', () => {
    const shape = (lang: 'en' | 'ja', key: Key) => {
      setLang(lang);
      return prose(t(key)).map(
        (el) => `${el.tagName}${el.tagName === 'UL' ? el.children.length : ''}`,
      );
    };
    for (const id of GUIDE_PARTS) {
      for (const key of [`docs.guide.${id}`, `docs.guide.${id}.b`] as Key[]) {
        expect(en[key].length, `${key} en`).toBeGreaterThan(0);
        expect(ja[key].length, `${key} ja`).toBeGreaterThan(0);
        expect(shape('ja', key), key).toEqual(shape('en', key));
      }
    }
    setLang('en');
  });

  // A new setting shows up in the guide by itself; a new section of Settings must be named in some part.
  it('lists every setting with its description and default, and names every other section of Settings', () => {
    for (const lang of ['en', 'ja'] as const) {
      setLang(lang);
      const all = settingsReference();
      for (const f of SETTINGS_SCHEMA) {
        const what = t(`set.${f.key}.d` as Key);
        expect(what.length, `set.${f.key}.d`).toBeGreaterThan(0);
        expect(all, f.key).toContain(what);
      }
    }
    setLang('en');
    const schema = new Set(SETTINGS_SCHEMA.map((f) => `set.${f.key}`));
    for (const lang of ['en', 'ja'] as const) {
      const table = lang === 'en' ? words : (ja as Record<string, string>);
      const text = guide(lang);
      for (const key of Object.keys(en).filter(
        (k) => /^set\.[A-Za-z]+$/.test(k) && !schema.has(k),
      )) {
        const label = table[key]!;
        if (/[.。]$/.test(label)) continue; // a message shown in Settings, not a section
        expect(text, `${key} ${lang}`).toContain(label.slice(label.indexOf(': ') + 2));
      }
    }
  });

  it('quotes Settings labels as they are written', () => {
    const labels = new Set(
      Object.keys(en)
        .filter((k) => /^set\.[A-Za-z]+$/.test(k))
        .map((k) => words[k]),
    );
    for (const quoted of guide('en').matchAll(/“([^”]+: [^”]+)”/g)) {
      const q = quoted[1]!;
      if (!/^[A-Z][a-z]+( [a-z]+)?: [A-Z]/.test(q) || q.includes('…')) continue;
      expect(labels.has(q), q).toBe(true);
    }
  });

  it('names no Docs part the same as a tab, so tab search never shows two cards with one name', () => {
    for (const lang of ['en', 'ja'] as const) {
      setLang(lang);
      const tabs = new Set(VIEWS.filter((v) => v.launch).map((v) => t(v.title).toLowerCase()));
      for (const page of DOC_PAGES)
        expect(tabs.has(t(page.title).toLowerCase()), `${lang} ${page.id}`).toBe(false);
    }
    setLang('en');
  });
});
