import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NoteRow } from '../src/engine/protocol.ts';
import { h } from '../src/shared/h.ts';
import { setLang } from '../src/shared/i18n.ts';
import { scriptLanguage } from '../src/shared/note-script.ts';
import { readNoteState, writeNoteState } from '../src/shared/note-state.ts';
import { createSettings } from '../src/shared/settings.ts';
import { detectLanguage, resetTranslation, translateText } from '../src/shared/translate.ts';
import { translateItems, translationOf } from '../src/views/note-translate.ts';
import type { ViewEnv } from '../src/views/registry.ts';

const g = globalThis as Record<string, unknown>;
afterEach(() => {
  delete g.Translator;
  delete g.LanguageDetector;
  resetTranslation();
  localStorage.clear();
  document.body.replaceChildren();
  setLang('en');
});
const row = (text: string): NoteRow =>
  ({
    kind: 'note',
    id: 'n1',
    segments: [{ k: 'text', text }],
    media: [],
    quotes: [],
  }) as unknown as NoteRow;
const env = { instance: 'tr', settings: createSettings() } as unknown as ViewEnv;

/** A browser with the built-in APIs: the detector answers `lang`, the translator brackets the text. */
function browser(lang: string, confidence = 0.9, pairs = 'available') {
  const create = vi.fn(async (o: { sourceLanguage: string; targetLanguage: string }) => ({
    translate: async (text: string) => `[${o.sourceLanguage}>${o.targetLanguage}] ${text}`,
  }));
  g.Translator = { availability: async () => pairs, create };
  g.LanguageDetector = {
    availability: async () => 'available',
    create: async () => ({ detect: async () => [{ detectedLanguage: lang, confidence }] }),
  };
  return create;
}
const note = (): { el: HTMLElement; anchor: HTMLElement } => {
  const anchor = h('button', {});
  const el = h(
    'article',
    { class: 'note' },
    h('div', { class: 'nrow' }, h('div', { class: 'nmain' }, h('div', { class: 'acts' }, anchor))),
  );
  document.body.append(el);
  return { el, anchor };
};
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('the language of a note', () => {
  it('reads the script when no detector answers', () => {
    expect(scriptLanguage('今日はいい天気ですね')).toBe('ja');
    expect(scriptLanguage('안녕하세요')).toBe('ko');
    expect(scriptLanguage('今天天气很好，我们出门了')).toBe('zh');
    expect(scriptLanguage('今天天氣很好，我們出門了')).toBe('zh-Hant');
    expect(scriptLanguage('สวัสดีตอนเช้า')).toBe('th');
    expect(scriptLanguage('The word 気 comes up a lot in this book')).toBeUndefined();
    expect(scriptLanguage('Bonjour à tous')).toBeUndefined();
  });
  it('trusts the detector only when it is sure', async () => {
    browser('fr', 0.3);
    expect(await detectLanguage('Bonjour')).toBeUndefined();
    resetTranslation();
    browser('fr-FR', 0.8);
    expect(await detectLanguage('Bonjour')).toBe('fr');
  });
});

describe('a browser that never answers', () => {
  const never = () => new Promise<never>(() => {});
  afterEach(() => void vi.useRealTimers());
  it('falls back from its detector', async () => {
    vi.useFakeTimers();
    g.LanguageDetector = { availability: never, create: never };
    const asked = detectLanguage('今日はいい天気ですね');
    await vi.advanceTimersByTimeAsync(3_100);
    expect(await asked).toBe('ja');
  });
  it.each([
    ['availability', { availability: never, create: never }, 3_100],
    [
      'a model that never comes',
      { availability: async () => 'downloadable', create: never },
      20_100,
    ],
  ])('ends the wait on %s', async (_, translator, ms) => {
    vi.useFakeTimers();
    g.Translator = translator;
    const asked = translateText('こんにちは', 'en', { from: 'ja' });
    await vi.advanceTimersByTimeAsync(ms);
    expect((await asked).k).toBe('failed');
  });
});

describe('translating', () => {
  it('says so where the browser has no translator', async () => {
    expect(await translateText('Bonjour', 'en')).toEqual({ k: 'unsupported' });
  });
  it('gives the translator no bold marks to lose', async () => {
    browser('en');
    expect(await translateText('🔥 **LIVE AIRDROP!** 🔥', 'ja')).toMatchObject({
      text: '[en>ja] 🔥 LIVE AIRDROP! 🔥',
    });
  });
  it('translates into the interface language once, and keeps the answer', async () => {
    const create = browser('ja');
    expect(await translateText('こんにちは', 'en')).toEqual({
      k: 'done',
      from: 'ja',
      text: '[ja>en] こんにちは',
    });
    await translateText('こんにちは', 'en');
    expect(create).toHaveBeenCalledTimes(1);
  });
  it('does not translate a note already in the reader’s language, nor an unsupported pair', async () => {
    browser('en');
    expect(await translateText('Hello', 'en')).toEqual({ k: 'same', from: 'en' });
    resetTranslation();
    browser('xx', 0.9, 'unavailable');
    expect(await translateText('Hello', 'en')).toEqual({ k: 'pair', from: 'xx' });
  });
});

describe('Translate in the note menu', () => {
  it('puts the translation under the text, above the actions, and Hide takes it away', async () => {
    browser('ja');
    const { el, anchor } = note();
    const [item] = translateItems(row('こんにちは'), env, anchor);
    expect(item?.label).toBe('Translate');
    item?.run?.();
    const panel = el.querySelector<HTMLElement>('.nmain > .trans');
    expect(panel?.nextElementSibling?.classList.contains('acts')).toBe(true);
    expect(panel?.querySelector('.tline span')?.textContent).toBe('Translating on this device…');
    await settle();
    expect(panel?.querySelector('.tline span')?.textContent).toBe(
      'Translated from Japanese on this device',
    );
    expect(panel?.querySelector('.text')?.textContent).toBe('[ja>en] こんにちは');
    expect(readNoteState('tr', 'n1').translated).toBe(true);
    expect(translateItems(row('こんにちは'), env, anchor)[0]?.label).toBe('Hide translation');
    panel?.querySelector<HTMLButtonElement>('.lnk')?.click();
    expect(el.querySelector('.trans')).toBeNull();
    expect(readNoteState('tr', 'n1').translated).toBe(false);
  });
  it('is not offered for a note without words, and a redrawn note keeps a shown translation', async () => {
    browser('ja');
    expect(translateItems(row('  '), env, note().anchor)).toEqual([]);
    expect(translationOf(row('こんにちは'), env)).toBeNull();
    writeNoteState('tr', 'n1', { translated: true });
    const panel = translationOf(row('こんにちは'), env);
    await settle();
    expect(panel?.querySelector('.text')?.textContent).toBe('[ja>en] こんにちは');
  });
  it('says in Japanese what the browser cannot do', async () => {
    setLang('ja');
    const { el, anchor } = note();
    translateItems(row('Hello'), env, anchor)[0]?.run?.();
    await settle();
    expect(el.querySelector('.trans .tline span')?.textContent).toBe(
      'このブラウザは端末内で翻訳できません。最新のブラウザでは利用できます。',
    );
  });
});
