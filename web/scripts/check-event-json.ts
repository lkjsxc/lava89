import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { type Browser, chromium } from 'playwright-core';
import { browserTmp } from './browser-tmp.ts';

const pane = { type: 'pane', id: 'read', tabs: ['home', 'global'], active: 'home' };
const fixtureTime = Date.UTC(2026, 11, 4, 6, 0);
const words = {
  en: { id: 'Copy event ID', open: 'Open as JSON', copy: 'Copy JSON', removed: 'Copy lava89 link' },
  ja: {
    id: 'イベントIDをコピー',
    open: 'JSONで開く',
    copy: 'JSONをコピー',
    removed: 'lava89のリンクをコピー',
  },
};
const report = process.env.LAVA89_MENU_SHOTS;
if (report) mkdirSync(report, { recursive: true });
process.env.TMPDIR = browserTmp(resolve(process.env.TMPDIR ?? '../tmp/temp'));
const server = spawn(process.execPath, [
  'scripts/serve.ts',
  '--port=0',
  '--test-relay=ws://127.0.0.1:1',
]);
let browser: Browser | undefined;
try {
  const base = await new Promise<string>((done, fail) => {
    server.stdout.once('data', (data) => done(String(data).trim()));
    server.once('error', fail);
    server.once('exit', (code) => fail(new Error(`server exited ${code}`)));
  });
  browser = await chromium.launch({
    executablePath:
      process.env.LAVA89_CHROME ??
      `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`,
    args: ['--no-sandbox'],
  });
  for (const width of [390, 1440]) {
    for (const language of ['en', 'ja'] as const) {
      for (const theme of ['light', 'dark'] as const) {
        const ctx = await browser.newContext({
          viewport: { width, height: width === 390 ? 844 : 900 },
          serviceWorkers: 'block',
        });
        try {
          const errors: string[] = [];
          let engineLoads = 0;
          await ctx.route('**/*', (route) =>
            route.request().url().startsWith(base)
              ? route.continue()
              : route.fulfill({ status: 204 }),
          );
          // Mock event timestamps are relative to the Worker's startup minute.
          await ctx.route(`${base}/engine-*.js`, async (route) => {
            engineLoads++;
            const response = await route.fetch();
            await route.fulfill({
              response,
              body: `Date.now = () => ${fixtureTime};\n${await response.text()}`,
            });
          });
          await ctx.routeWebSocket('**/*', (socket) => socket.close());
          await ctx.addInitScript(
            ({ pane, language, theme }) => {
              localStorage.setItem('lkjstr:mock', JSON.stringify({ live: false }));
              localStorage.setItem(
                'lkjstr:settings',
                JSON.stringify({ language, theme, relativeTime: true }),
              );
              if (!localStorage.getItem('lkjstr:layout:main'))
                localStorage.setItem('lkjstr:layout:main', JSON.stringify(pane));
              Object.defineProperty(navigator, 'clipboard', {
                value: {
                  writeText: async (text: string) => {
                    sessionStorage.setItem('copied', text);
                  },
                },
              });
            },
            { pane, language, theme },
          );
          const page = await ctx.newPage();
          page.setDefaultTimeout(10000);
          page.on('pageerror', (error) => errors.push(error.message));
          await page.goto(base);
          const tileLabel = language === 'en' ? 'Tile menu' : 'タイルのメニュー';
          const tile = page.getByTitle(tileLabel, { exact: true }).first();
          await tile.click();
          const tileMenu = page.getByRole('menu');
          await tileMenu.waitFor();
          assert.equal(
            await tileMenu
              .getByRole('menuitem', {
                name: language === 'en' ? 'Split right' : '右に分割',
                exact: true,
              })
              .count(),
            0,
          );
          assert.equal(
            await tileMenu
              .getByRole('menuitem', {
                name: language === 'en' ? 'Split down' : '下に分割',
                exact: true,
              })
              .count(),
            0,
          );
          if (report)
            await page.screenshot({ path: `${report}/tile-${width}-${theme}-${language}.png` });
          await page.keyboard.press('Escape');
          const row = page
            .locator('.view[data-kind="home"]:visible .note[data-note]:has(.a-more)')
            .first();
          const id = await row.getAttribute('data-note');
          assert.match(id ?? '', /^[0-9a-f]{64}$/);
          const more = row.locator('.a-more').first();
          const menu = page.getByRole('menu');
          await more.click();
          await menu.getByRole('menuitem', { name: words[language].id, exact: true }).waitFor();
          assert.equal(
            await menu
              .getByRole('menuitem', { name: words[language].removed, exact: true })
              .count(),
            0,
          );
          if (report)
            await page.screenshot({ path: `${report}/menu-${width}-${theme}-${language}.png` });
          await menu.getByRole('menuitem', { name: words[language].id, exact: true }).click();
          assert.equal(await page.evaluate(() => sessionStorage.getItem('copied')), id);
          await more.click();
          await menu.getByRole('menuitem', { name: words[language].open, exact: true }).click();
          const tab = page.locator('.tab.active[data-view^="event-json"]');
          const code = page.locator('.view[data-kind="event-json"]:visible .event-json-code');
          await code.waitFor();
          const json = (await code.textContent())!;
          assert.equal(JSON.parse(json).id, id);
          assert.equal(
            await tab.evaluate((el) => el.previousElementSibling?.getAttribute('data-view')),
            'home',
          );
          const label = tab.getByText(`JSON ${id?.slice(0, 6)}`, { exact: true });
          await label.waitFor();
          assert.equal(await tab.getAttribute('title'), id);
          if (width === 1440) {
            assert.equal(await label.evaluate((el) => el.scrollWidth <= el.clientWidth), true);
          }
          const lines = code.locator('.event-json-line');
          assert.equal(await lines.count(), json.split('\n').length);
          assert.equal(await lines.nth(1).evaluate((el) => getComputedStyle(el).display), 'block');
          await page.getByRole('button', { name: words[language].copy, exact: true }).click();
          assert.equal(await page.evaluate(() => sessionStorage.getItem('copied')), json);
          if (report)
            await page.screenshot({ path: `${report}/json-${width}-${theme}-${language}.png` });
          await page.waitForFunction(() =>
            localStorage.getItem('lkjstr:layout:main')?.includes('event-json'),
          );
          await page.reload();
          await code.waitFor();
          assert.equal(await code.textContent(), json);
          assert.equal(await tab.getAttribute('title'), id);
          assert.equal(engineLoads, 2);
          assert.deepEqual(errors, []);
        } finally {
          await ctx.close();
        }
      }
    }
  }
  console.log('ok event JSON menu and reload at 390/1440, both languages and themes');
} finally {
  await browser?.close();
  if (server.exitCode === null && server.signalCode === null) {
    const closed = once(server, 'close');
    server.kill();
    await closed;
  }
}
