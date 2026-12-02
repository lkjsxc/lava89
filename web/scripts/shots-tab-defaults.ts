import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { chromium, type Page } from 'playwright-core';
import { browserTmp } from './browser-tmp.ts';

const here = new URL('.', import.meta.url);
process.env.TMPDIR = browserTmp(process.env.TMPDIR ?? new URL('../../tmp/temp', here).pathname);
await mkdir(process.env.TMPDIR, { recursive: true });
const shots = process.env.LAVA89_TAB_DEFAULTS_SHOTS;
if (shots) await mkdir(shots, { recursive: true });
const baseline = process.env.LAVA89_TAB_DEFAULTS_BASELINE;
const dist = baseline ?? process.env.LKJSTR_SMOKE_DIST;
const chrome =
  process.env.LAVA89_CHROME ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;
const server = spawn(process.execPath, [
  new URL('serve.ts', here).pathname,
  '--port=0',
  '--test-relay=ws://127.0.0.1:1',
  ...(dist ? [`--dist=${dist}`] : []),
]);
const former = { type: 'pane', id: 'acd12345', tabs: ['global', 'bookmarks'], active: 'global' };
const seedJoin = {
  migration: 'owner-audit-1',
  'layout:main': { type: 'pane', id: 'a', tabs: ['home', 'join', 'join~2'], active: 'join~2' },
  'layout:main:4': { type: 'pane', id: 'b', tabs: ['join~3'], active: 'join~3' },
  'view:main4:join~3': { title: 'Create account' },
  'closed:main1': [{ kind: 'join', pane: 'a', index: 0, state: {} }],
};
const home = (page: Page) => page.locator('.view[data-kind="home"]:visible .note').first();
async function tabsAre(page: Page, ids: string[], active: string) {
  await page.locator(`.view[data-kind="${active}"]:visible`).waitFor();
  const tabs = await page
    .locator('.tab[data-view]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-view')));
  assert.deepEqual(tabs, ids);
}

try {
  const [chunk] = await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(([code]) => {
      throw new Error(`server exited ${code}`);
    }),
  ]);
  const base = String(chunk).trim();
  const browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
  try {
    for (const width of [390, 1440]) {
      const shot = async (page: Page, name: string) => {
        if (shots) {
          await page.evaluate(() => document.fonts.ready);
          await page.evaluate(async () => {
            const shown = [...document.images].filter((img) => {
              const box = img.getBoundingClientRect();
              return box.height > 0 && box.bottom > 0 && box.top < innerHeight;
            });
            await Promise.allSettled(shown.map((img) => img.decode()));
          });
          await page.screenshot({ path: `${shots}/${name}-${width}.png` });
        }
      };
      const run = async (seed: object, path: string, check: (page: Page) => Promise<void>) => {
        const context = await browser.newContext({
          viewport: { width, height: width === 390 ? 844 : 900 },
          isMobile: width === 390,
          hasTouch: width === 390,
          locale: 'en-US',
          colorScheme: 'light',
        });
        try {
          await context.route('**/*', (route) =>
            route.request().url().startsWith(`${base}/`)
              ? route.continue()
              : route.fulfill({ status: 204 }),
          );
          await context.routeWebSocket('**/*', (socket) => socket.close());
          await context.addInitScript((saved) => {
            if (sessionStorage.getItem('tab-defaults')) return;
            sessionStorage.setItem('tab-defaults', '1');
            localStorage.setItem('lkjstr:mock', JSON.stringify({ live: false }));
            for (const [key, value] of Object.entries(saved))
              localStorage.setItem(`lkjstr:${key}`, JSON.stringify(value));
          }, seed);
          const page = await context.newPage();
          page.setDefaultTimeout(8000);
          const errors: string[] = [];
          page.on('pageerror', (error) => errors.push(error.message));
          await page.goto(`${base}${path}`);
          await check(page);
          assert.deepEqual(errors, []);
        } finally {
          await context.close();
        }
      };
      const pick = async (page: Page, index: number) => {
        await page.keyboard.press(`Alt+Shift+${index}`);
        await page
          .locator('lava89-spaces button.on', { hasText: new RegExp(`^${index}$`) })
          .waitFor();
      };
      await run(seedJoin, '/join', async (page) => {
        await page.waitForURL(`${base}/`);
        await page.locator('.toast').waitFor();
        if (baseline) await tabsAre(page, ['home', 'account'], 'account');
        else await tabsAre(page, ['home'], 'home');
        await page.reload();
        if (baseline) await tabsAre(page, ['home', 'account'], 'account');
        else await tabsAre(page, ['home'], 'home');
        await page.keyboard.press('Alt+Shift+T');
        assert.equal(await page.locator('.tab[data-view^="join"]').count(), 0);
        await shot(page, 'saved-join');
        await page.locator('[data-tab-search]').click();
        await page.locator('.tsearch input').fill('Create account');
        assert.equal(
          await page.getByRole('option', { name: /^Create account/ }).count(),
          baseline ? 1 : 0,
        );
        await shot(page, 'tab-search');
        if (!baseline) {
          await page.keyboard.press('Escape');
          await pick(page, 4);
          await tabsAre(page, ['new'], 'new');
          const saved = await page.evaluate(() => localStorage.getItem('lkjstr:layout:main:4'));
          assert.deepEqual(JSON.parse(saved ?? 'null')?.tabs, ['new']);
        }
      });
      await run({ 'layout:main:2': former }, '/', async (page) => {
        await home(page).waitFor();
        await pick(page, 2);
        if (baseline) await tabsAre(page, ['global', 'bookmarks'], 'global');
        else await tabsAre(page, ['new'], 'new');
        await shot(page, 'workspace-2-default');
        await page.reload();
        if (baseline) await tabsAre(page, ['global', 'bookmarks'], 'global');
        else await tabsAre(page, ['new'], 'new');
        await pick(page, 3);
        await tabsAre(page, ['new'], 'new');
      });
      await run({ 'layout:main:2': { ...former, active: 'bookmarks' } }, '/', async (page) => {
        await home(page).waitFor();
        await pick(page, 2);
        await tabsAre(page, ['global', 'bookmarks'], 'bookmarks');
        await shot(page, 'workspace-2-custom');
        await page.reload();
        await tabsAre(page, ['global', 'bookmarks'], 'bookmarks');
      });
      if (!baseline)
        await run({}, '/', async (page) => {
          await home(page).waitFor();
          await pick(page, 2);
          await tabsAre(page, ['new'], 'new');
        });
    }
  } finally {
    await browser.close();
  }
  console.log('ok tab defaults browser (390 and 1440)');
} finally {
  if (server.exitCode === null && server.signalCode === null) {
    const closed = once(server, 'close');
    server.kill();
    await closed;
  }
}
