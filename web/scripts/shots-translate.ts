// Translate in a note's "…" menu (docs/interface-translate.md): the translation under the first note of Home, the
// model still downloading, and a browser without an on-device translator. The browser's Translator and
// LanguageDetector are stood in for in the page, so the look does not depend on the host's Chrome build.
import type { Page } from 'playwright-core';
import type { Scene } from './shots-emoji.ts';

type Fake = 'done' | 'download' | 'none';
async function translate(page: Page, lang: 'ja' | 'en', fake: Fake): Promise<void> {
  await page.evaluate(
    ([fake, lang]) => {
      const g = globalThis as Record<string, unknown>;
      if (fake === 'none') {
        delete g.Translator;
        delete g.LanguageDetector;
        return;
      }
      const from = lang === 'ja' ? 'en' : 'ja';
      g.LanguageDetector = {
        availability: async () => 'available',
        create: async () => ({
          detect: async () => [{ detectedLanguage: from, confidence: 0.97 }],
        }),
      };
      g.Translator = {
        availability: async () => (fake === 'done' ? 'available' : 'downloadable'),
        create: (o: { monitor?: (m: unknown) => void }) => {
          if (fake === 'done')
            return Promise.resolve({
              translate: async () =>
                lang === 'ja'
                  ? '川の上に朝霧。始発はまだ灯りをつけたまま走っている。'
                  : 'Morning fog over the river. The first train is still running with its lights on.',
            });
          o.monitor?.({
            addEventListener: (_: string, f: (e: { loaded: number }) => void) =>
              setTimeout(() => f({ loaded: 0.42 }), 0),
          });
          return new Promise(() => {});
        },
      };
    },
    [fake, lang] as const,
  );
  const row = page.locator('.view[data-kind="home"]:visible .note[data-note]:has(.text)').first();
  await row.locator('.acts > .a-more').click();
  await page.getByRole('menuitem', { name: lang === 'ja' ? '翻訳する' : 'Translate' }).click();
  await row.locator('.trans > .tline').waitFor();
  if (fake === 'done') await row.locator('.trans > .text').waitFor();
  if (fake === 'download') await row.locator('.trans', { hasText: '42%' }).waitFor();
}

export async function translateShots(scene: Scene, lang: 'ja' | 'en'): Promise<void> {
  await scene('translate', '/', (page) => translate(page, lang, 'done'));
  await scene('translate-download', '/', (page) => translate(page, lang, 'download'));
  await scene('translate-none', '/', (page) => translate(page, lang, 'none'));
}
