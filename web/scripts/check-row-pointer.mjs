// Check the built notification view and its nested card in a scrollable tile.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { browserTmp } from './browser-tmp.ts';

const arg = (name) => process.argv.find((s) => s.startsWith(`--${name}=`))?.slice(name.length + 3);
const out = arg('out');
const baseline = process.argv.includes('--baseline');
const now = Date.parse('2026-12-04T04:30:00Z');

async function run(browser, base, width) {
  const context = await browser.newContext({
    viewport: { width, height: width === 390 ? 844 : 900 },
    locale: 'en-US',
    timezoneId: 'UTC',
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  });
  try {
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== base) return route.abort();
      if (!url.pathname.startsWith('/engine-')) return route.continue();
      const response = await route.fetch();
      const source = await response.text();
      await route.fulfill({ response, body: `Date.now = () => ${now};\n${source}` });
    });
    await context.routeWebSocket('**/*', (socket) => socket.close());
    await context.addInitScript(() => {
      localStorage.setItem('lkjstr:mock', '{"live":false}');
      localStorage.setItem('lkjstr:settings', '{"theme":"light","language":"en"}');
      localStorage.setItem(
        'lkjstr:layout:main',
        JSON.stringify({
          type: 'pane',
          id: 'pointer',
          tabs: ['notifications'],
          active: 'notifications',
        }),
      );
    });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    await page.clock.setFixedTime(now);
    await page.goto(base);
    const tile = page.locator('.view[data-kind="notifications"]:visible');
    const card = tile.locator('.notif .minicard[data-context-state="ok"]').first();
    await card.waitFor();
    await card.scrollIntoViewIfNeeded();
    assert.ok(await tile.evaluate((el) => el.scrollHeight > el.clientHeight));
    if (out)
      await card.screenshot({
        path: join(out, `nested-card-${width}.png`),
        animations: 'disabled',
      });

    const threads = page.locator('.tab[data-view^="thread"]');
    const initial = await threads.count();
    const text = card.locator('.minitext').first();
    const middle = (where, type) =>
      where.evaluate(
        (el, name) =>
          el.dispatchEvent(new MouseEvent(name, { button: 1, bubbles: true, cancelable: true })),
        type,
      );
    // The old card is excluded by Notifications but did not cancel autoscroll itself.
    assert.equal(await middle(text, 'mousedown'), baseline);
    assert.equal(await middle(card.locator('.minihead > .name'), 'mousedown'), true);
    assert.equal(
      await text.evaluate((el) => {
        const link = document.createElement('a');
        link.href = 'https://example.test/';
        el.append(link);
        const allowed = link.dispatchEvent(
          new MouseEvent('mousedown', {
            button: 1,
            bubbles: true,
            cancelable: true,
          }),
        );
        link.remove();
        return allowed;
      }),
      true,
    );
    await text.evaluate((el) => {
      const target = document.createElement('span');
      target.className = 'pointer-test-hit';
      target.style.userSelect = 'text';
      target.textContent = 'Selection fixture';
      el.append(target);
      getSelection().selectAllChildren(target);
    });
    assert.ok(await page.evaluate(() => String(getSelection())));
    await middle(text, 'auxclick');
    assert.equal(await threads.count(), initial);
    await page.evaluate(() => getSelection().removeAllRanges());

    if (baseline) await middle(text, 'auxclick');
    else await text.locator('.pointer-test-hit').click({ button: 'middle' });
    await threads.nth(initial).waitFor();
    assert.equal(await threads.count(), initial + 1);
    assert.equal(await page.locator('.tab.active').getAttribute('data-view'), 'notifications');
    await card.locator('.minihead > .name').click();
    await page.locator('.tab.active[data-view^="profile"]').waitFor();
    assert.equal(await threads.count(), initial + 1);
  } finally {
    await context.close();
  }
}

if (out) await mkdir(out, { recursive: true });
process.env.TMPDIR = browserTmp(process.env.TMPDIR ?? tmpdir());
const server = spawn(
  process.execPath,
  [
    fileURLToPath(new URL('./serve.ts', import.meta.url)),
    '--port=0',
    '--test-relay=ws://127.0.0.1:1',
    ...(arg('dist') ? [`--dist=${arg('dist')}`] : []),
  ],
  { stdio: ['ignore', 'pipe', 'inherit'] },
);
const exited = once(server, 'close');
let browser;
try {
  const base = await Promise.race([
    once(server.stdout, 'data').then(([value]) => String(value).trim()),
    exited.then(([code]) => assert.fail(`local server exited ${code}`)),
  ]);
  browser = await chromium.launch({
    executablePath: process.env.LAVA89_CHROME,
    args: ['--no-sandbox'],
  });
  for (const width of [390, 1440]) await run(browser, base, width);
} finally {
  try {
    await browser?.close();
  } finally {
    if (server.exitCode === null) server.kill();
    await exited;
  }
}
console.log('ok check row pointer');
