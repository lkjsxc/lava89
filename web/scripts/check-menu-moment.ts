import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { type Browser, chromium, type Page } from 'playwright-core';
import { browserTmp } from './browser-tmp.ts';
import { eventControls, restoreMenu } from './menu-moment-scenes.ts';

const view = '.view[data-kind="their-home"]:visible';
const active = '.pane .tab.active[data-view^="their-home"]';
const pane = (id: string, tabs: string[]) => ({ type: 'pane', id, tabs, active: tabs[0] });
const layout = {
  type: 'split',
  id: 'review',
  dir: 'row',
  sizes: [0.65, 0.35],
  children: [pane('read', ['home', 'notifications']), pane('side', ['global'])],
};

async function destination(page: Page) {
  await page.locator(`${view} .moment`).waitFor();
  return page.locator(active).evaluate((tab) => {
    const id = tab.getAttribute('data-view');
    const key = Object.keys(localStorage).find(
      (key) => key.startsWith('lkjstr:view:main') && key.endsWith(`:${id}`),
    );
    const { pubkey, at, title } = JSON.parse(key ? (localStorage.getItem(key) ?? '{}') : '{}');
    return {
      kind: id?.split('~')[0],
      pane: tab.closest('.pane')?.getAttribute('data-pane'),
      previous: tab.previousElementSibling?.getAttribute('data-view'),
      pubkey,
      at,
      title,
    };
  });
}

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
    for (const language of ['en', 'ja']) {
      const ctx = await browser.newContext({
        viewport: { width, height: width === 390 ? 844 : 900 },
        serviceWorkers: 'block',
      });
      try {
        const errors: string[] = [];
        await ctx.route('**/*', (route) =>
          route.request().url().startsWith(base)
            ? route.continue()
            : route.fulfill({ status: 204 }),
        );
        await ctx.routeWebSocket('**/*', (socket) => socket.close());
        await ctx.addInitScript(
          ({ layout, language }) => {
            localStorage.setItem('lkjstr:mock', JSON.stringify({ live: false }));
            localStorage.setItem(
              'lkjstr:settings',
              JSON.stringify({ language, relativeTime: true }),
            );
            localStorage.setItem('lkjstr:layout:main', JSON.stringify(layout));
          },
          { layout, language },
        );
        const page = await ctx.newPage();
        page.setDefaultTimeout(10000);
        page.on('pageerror', (error) => errors.push(error.message));
        await page.goto(base);
        for (const kind of ['note', 'reaction', 'repost', 'zap'] as const) {
          const controls = await eventControls(page, kind);
          const millisecond = Number(
            await controls.time.locator('time').getAttribute('data-relative-at'),
          );
          assert(millisecond > 0, `${kind} time exposes its exact timestamp`);
          await controls.time.click();
          const byTime = await destination(page);
          assert.match(byTime.pubkey ?? '', /^[a-f0-9]{64}$/);
          assert.equal(byTime.at, millisecond);
          assert.equal(byTime.kind, 'their-home');
          assert.equal(byTime.pane, 'read');
          assert.equal(byTime.previous, kind === 'note' ? 'home' : 'notifications');
          assert.ok(byTime.title);
          await page.locator(active).click({ button: 'middle' });
          // A zap's ⋯ held only this moment, so it is gone; the time is its way there (scripts/check-menus.ts).
          if (kind === 'zap') {
            assert.equal(await controls.more.count(), 0, 'zap keeps a ⋯ for its moment');
            continue;
          }
          await (await controls.openMenu()).click();
          assert.deepEqual(await destination(page), byTime, `${kind} opens the time button's tab`);
          await page.locator(active).click({ button: 'middle' });
        }
        await page.locator('.pane .tab[data-view="home"]').click();
        await (await restoreMenu(page)).click();
        await page.locator('.pane[data-pane="side"]').waitFor();
        assert.equal(await page.locator('.pane.max').count(), 0);
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
      }
    }
  }
  console.log('ok menu moment and restore in both languages');
} finally {
  await browser?.close();
  if (server.exitCode === null && server.signalCode === null) {
    const closed = once(server, 'close');
    server.kill();
    await closed;
  }
}
