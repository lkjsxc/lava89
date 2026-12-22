// The downloadable translator's surfaces (docs/interface-translate.md): consent before any byte is fetched,
// progress and Cancel, a retryable failed download, naming the note's language, and Settings' stored models.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLang } from '../src/shared/i18n.ts';
import { scriptLanguage } from '../src/shared/note-script.ts';
import { resetTranslation } from '../src/shared/translate.ts';
import { translationEntry } from '../src/views/settings-translation.ts';
import { createTranslatePanel } from '../src/views/translate-panel.ts';

type Options = {
  allowDownload?: boolean;
  signal?: AbortSignal;
  onProgress?: (loaded: number, total: number) => void;
};
const offline = vi.hoisted(() => ({
  enabled: vi.fn(() => true),
  translate: vi.fn(),
  language: vi.fn(),
  stored: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('../src/shared/offline-translator.ts', () => ({ offlineTranslation: offline }));

beforeEach(() => {
  offline.translate.mockResolvedValue({ k: 'unsupported' });
  offline.language.mockImplementation(async (text: string) => scriptLanguage(text));
});
afterEach(() => {
  vi.resetAllMocks();
  offline.enabled.mockReturnValue(true);
  resetTranslation();
  document.body.replaceChildren();
  setLang('en');
});
const settle = () => new Promise((r) => setTimeout(r, 0));
const plan = (downloadBytes: number, cachedBytes = 0) => ({ cachedBytes, downloadBytes });
const hooks = () => ({ from: undefined, choose: vi.fn(), hide: vi.fn() });
function panel(text: string, h = hooks()) {
  const el = createTranslatePanel(text, 'en', h);
  document.body.append(el);
  const words = () => el.querySelector('.tline span')?.textContent;
  const press = (name: string) =>
    [...el.querySelectorAll<HTMLButtonElement>('button')]
      .find((b) => b.textContent === name)
      ?.click();
  return { el, words, press, hooks: h };
}

describe('the downloadable model', () => {
  it('asks before downloading, shows progress with Cancel, and Cancel asks again', async () => {
    offline.translate.mockResolvedValueOnce({ k: 'consent', plan: plan(59_729_687) });
    const p = panel('今日はいい天気ですね');
    await settle();
    expect(offline.translate).toHaveBeenLastCalledWith(
      '今日はいい天気ですね',
      'ja',
      'en',
      expect.objectContaining({ allowDownload: false }),
    );
    expect(p.words()).toBe(
      'Translating Japanese into English on this device needs a 59.7 MB download from Mozilla, once. Notes are translated here and never sent anywhere.',
    );
    let options: Options = {};
    offline.translate.mockImplementationOnce(
      (_t: string, _f: string, _to: string, o: Options) =>
        new Promise((resolve) => {
          options = o;
          o.signal?.addEventListener('abort', () => resolve({ k: 'cancelled' }));
        }),
    );
    p.press('Download 59.7 MB');
    await settle();
    expect(options.allowDownload).toBe(true);
    options.onProgress?.(25_000_000, 59_729_687);
    expect(p.words()).toBe('Downloading the Japanese → English model… 41% of 59.7 MB');
    const cancel = p.el.querySelector<HTMLButtonElement>('.tline .lnk');
    options.onProgress?.(26_000_000, 59_729_687);
    expect(p.el.querySelector('.tline .lnk')).toBe(cancel);
    expect(p.words()).toBe('Downloading the Japanese → English model… 43% of 59.7 MB');
    offline.translate.mockResolvedValueOnce({ k: 'consent', plan: plan(34_000_000, 25_729_687) });
    p.press('Cancel');
    await settle();
    expect(options.signal?.aborted).toBe(true);
    expect(p.el.querySelector('.btn')?.textContent).toBe('Download 34 MB');
  });

  it('offers Try again after a failed download, which downloads again', async () => {
    offline.translate.mockResolvedValueOnce({ k: 'consent', plan: plan(54_562_072) });
    const p = panel('今日はいい天気ですね');
    await settle();
    offline.translate.mockResolvedValueOnce({ k: 'failed' });
    p.press('Download 54.6 MB');
    await settle();
    expect(p.words()).toBe(
      'The download stopped before it finished. Check the connection and try again.',
    );
    offline.translate.mockResolvedValueOnce({ k: 'done', text: 'Nice weather today.' });
    p.press('Try again');
    await settle();
    expect(offline.translate.mock.lastCall?.[3]).toMatchObject({ allowDownload: true });
    expect(p.el.querySelector('.text')?.textContent).toBe('Nice weather today.');
  });

  it('stops its request when hidden', async () => {
    let signal: AbortSignal | undefined;
    offline.translate.mockImplementationOnce(
      (_t: string, _f: string, _to: string, o: Options) => (
        (signal = o.signal), new Promise(() => {})
      ),
    );
    const p = panel('今日はいい天気ですね');
    await settle();
    p.press('Hide');
    expect(signal?.aborted).toBe(true);
    expect(p.hooks.hide).toHaveBeenCalled();
  });
});

describe('the note’s language', () => {
  it('lets the reader name it when it cannot be told, and keeps the choice', async () => {
    const p = panel('lol');
    await settle();
    expect(p.words()).toBe("Couldn't tell which language this note is in.");
    offline.translate.mockResolvedValueOnce({ k: 'done', text: 'lol' });
    const list = p.el.querySelector<HTMLSelectElement>('select')!;
    list.value = 'ja';
    list.dispatchEvent(new Event('change'));
    await settle();
    expect(p.hooks.choose).toHaveBeenCalledWith('ja');
    expect(offline.translate.mock.lastCall?.slice(1, 3)).toEqual(['ja', 'en']);
    expect(p.words()).toBe('Translated from Japanese on this device');
  });
  it('says a language without a model cannot be translated here', async () => {
    const p = panel('नमस्ते दुनिया');
    await settle();
    expect(p.words()).toBe("This browser can't translate Hindi into English yet.");
  });
  it('can be corrected before a download is agreed to', async () => {
    offline.translate.mockResolvedValue({ k: 'consent', plan: plan(36_000_000) });
    const p = panel('今日はいい天気ですね');
    await settle();
    const list = p.el.querySelector<HTMLSelectElement>('select')!;
    expect([...list.options].map((o) => o.value)).not.toContain('ja');
    list.value = 'zh';
    list.dispatchEvent(new Event('change'));
    await settle();
    expect(p.words()).toContain('Translating Chinese into English');
    expect(offline.translate.mock.lastCall?.[3]).toMatchObject({ allowDownload: false });
  });
});

describe('Settings: translation models', () => {
  it('lists each direction and the room taken, and removes after asking', async () => {
    offline.stored.mockResolvedValueOnce({
      k: 'stored',
      stored: {
        bytes: 59_729_687,
        pairs: { 'ja>en': plan(0, 59_729_687), 'en>ja': plan(49_601_566, 4_960_506) },
      },
    });
    const { entry, dispose } = translationEntry();
    document.body.append(entry.node);
    await settle();
    const text = () => entry.node.textContent;
    expect(text()).toContain('Japanese → EnglishOn this device');
    expect(text()).toContain('English → JapanesePartly downloaded, 49.6 MB to go');
    expect(entry.node.querySelector('.tstore')?.textContent).toBe('59.7 MB on this deviceRemove');
    const press = (name: string) =>
      [...entry.node.querySelectorAll<HTMLButtonElement>('button')]
        .find((b) => b.textContent === name)
        ?.click();
    press('Remove');
    expect(offline.remove).not.toHaveBeenCalled();
    expect(entry.node.querySelector('.tstore span')?.textContent).toBe(
      'Remove 59.7 MB of translation models from this device? Translating again downloads them again.',
    );
    offline.remove.mockResolvedValueOnce({ k: 'removed' });
    offline.stored.mockResolvedValueOnce({
      k: 'stored',
      stored: { bytes: 0, pairs: { 'ja>en': plan(59_729_687), 'en>ja': plan(54_562_072) } },
    });
    press('Remove');
    await settle();
    expect(offline.remove).toHaveBeenCalledTimes(1);
    expect(entry.node.querySelector('.tstore')?.textContent).toBe(
      'Nothing is stored on this device.',
    );
    dispose();
  });
});
