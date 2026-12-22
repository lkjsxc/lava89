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
        // Nor can it run the downloadable translator, which needs WebAssembly in the page.
        delete g.WebAssembly;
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
  await row.locator('.acts:not(.ref-acts) > .a-more').click();
  await page.getByRole('menuitem', { name: lang === 'ja' ? '翻訳する' : 'Translate' }).click();
  await row.locator('.trans > .tline').waitFor();
  if (fake === 'done') await row.locator('.trans > .text').waitFor();
  if (fake === 'download') await row.locator('.trans', { hasText: '42%' }).waitFor();
}

/** The downloadable translator's Worker, stood in for: models not yet here (or partly), a download held at 42%. */
async function standIn(page: Page, lang: 'ja' | 'en', detected: string): Promise<void> {
  await page.evaluate(
    ([lang, detected]) => {
      const g = globalThis as Record<string, unknown>;
      delete g.Translator;
      g.LanguageDetector = {
        availability: async () => 'available',
        create: async () => ({
          detect: async () => [{ detectedLanguage: detected, confidence: 0.97 }],
        }),
      };
      const Real = Worker;
      const total = lang === 'ja' ? 39_851_000 : 40_911_063;
      const pending = { cachedBytes: 4_960_506, downloadBytes: total - 4_960_506 };
      // The app calls it with new, so it stays a constructor; other Workers are the real ones.
      g.Worker = new Proxy(Real, {
        construct(target, [url, options]: [string, WorkerOptions?]) {
          if (options?.name !== 'lava89-translation') return new target(url, options);
          const w = {
            onmessage: null as null | ((e: { data: unknown }) => void),
            onerror: null,
            onmessageerror: null,
            terminate() {},
            postMessage(req: { k: string; allowDownload?: boolean }) {
              const say = (data: unknown) => setTimeout(() => w.onmessage?.({ data }), 0);
              if (req.k === 'stored')
                say({
                  k: 'result',
                  value: {
                    k: 'stored',
                    stored: {
                      bytes: 59_729_687 + 37_014_089 + 5_633_000,
                      pairs: {
                        'ja>en': { cachedBytes: 40_911_063, downloadBytes: 0 },
                        'es>en': { cachedBytes: 30_039_169, downloadBytes: 0 },
                        'en>ja': { cachedBytes: 9_885_141, downloadBytes: 29_965_859 },
                      },
                    },
                  },
                });
              else if (req.k === 'detect')
                say({ k: 'result', value: { k: 'language', tag: detected } });
              else if (req.k === 'translate' && !req.allowDownload)
                say({ k: 'result', value: { k: 'consent', plan: pending } });
              else if (req.k === 'translate')
                say({
                  k: 'progress',
                  loaded: pending.cachedBytes + Math.ceil(pending.downloadBytes * 0.42),
                  total,
                });
            },
          };
          return w;
        },
      });
    },
    [lang, detected] as const,
  );
}

async function offline(page: Page, lang: 'ja' | 'en', step: 'consent' | 'getting' | 'choose') {
  await standIn(page, lang, step === 'choose' ? 'hi' : lang === 'ja' ? 'en' : 'ja');
  const row = page.locator('.view[data-kind="home"]:visible .note[data-note]:has(.text)').first();
  await row.locator('.acts:not(.ref-acts) > .a-more').click();
  await page.getByRole('menuitem', { name: lang === 'ja' ? '翻訳する' : 'Translate' }).click();
  await row.locator('.trans > .tline').waitFor();
  if (step === 'choose') return void (await row.locator('.trans .tline select.tfrom').waitFor());
  await row.locator('.trans > .tacts .btn').waitFor();
  if (step === 'getting') {
    await row.locator('.trans > .tacts .btn').click();
    await page.mouse.move(1, 1); // the panel is shorter now; the pointer would rest on a reaction below it
    await row.locator('.trans', { hasText: '42%' }).waitFor();
  }
}

async function stored(page: Page, lang: 'ja' | 'en'): Promise<void> {
  await standIn(page, lang, 'ja');
  const word = lang === 'ja' ? '設定' : 'Settings';
  await page.keyboard.press('Alt+Shift+N');
  await page.keyboard.type(word);
  await page.locator('.ncard > b').getByText(word, { exact: true }).first().click();
  const view = page.locator('.view[data-kind="settings"]:visible');
  await view.locator('.ssearch input').fill(lang === 'ja' ? '翻訳モデル' : 'translation models');
  await view.locator('[data-entry="translation"] .tstore .btn').waitFor();
}

export async function translateShots(scene: Scene, lang: 'ja' | 'en'): Promise<void> {
  await scene('translate', '/', (page) => translate(page, lang, 'done'));
  await scene('translate-download', '/', (page) => translate(page, lang, 'download'));
  await scene('translate-none', '/', (page) => translate(page, lang, 'none'));
  await scene('translate-consent', '/', (page) => offline(page, lang, 'consent'));
  await scene('translate-getting', '/', (page) => offline(page, lang, 'getting'));
  await scene('translate-choose', '/', (page) => offline(page, lang, 'choose'));
  await scene('translate-stored', '/', (page) => stored(page, lang));
}
