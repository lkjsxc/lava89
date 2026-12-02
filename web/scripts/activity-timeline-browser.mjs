import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const out = process.env.ACTIVITY_SHOTS;
const before = process.argv.includes('--before');
if (out) mkdirSync(out, { recursive: true });
const server = spawn(
  process.execPath,
  ['scripts/serve.ts', '--port=0', '--test-relay=ws://127.0.0.1:1'],
  { stdio: 'pipe' },
);
let browser;
try {
  const base = await new Promise((resolve, reject) => {
    server.stdout.once('data', (data) => resolve(String(data).trim()));
    server.once('error', reject);
    server.once('exit', (code) => reject(new Error(`serve exited ${code}`)));
  });
  browser = await chromium.launch({
    args: ['--no-sandbox'],
    ...(process.env.LAVA89_CHROME ? { executablePath: process.env.LAVA89_CHROME } : {}),
  });
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ]) {
    const ctx = await browser.newContext({
      viewport: { width, height },
      locale: 'ja-JP',
      colorScheme: 'light',
    });
    await ctx.route('**/*', (r) =>
      r.request().url().startsWith(base) ? r.continue() : r.fulfill({ status: 204, body: '' }),
    );
    await ctx.routeWebSocket('**/*', (s) => s.close());
    await ctx.addInitScript(() => {
      localStorage.setItem('lkjstr:mock', '{"live":false}');
      localStorage.setItem(
        'lkjstr:layout:main',
        JSON.stringify({
          type: 'pane',
          id: 'activity-test',
          tabs: ['activity'],
          active: 'activity',
        }),
      );
    });
    const page = await ctx.newPage();
    await page.goto(base);
    const view = page.locator('.view[data-kind="activity"]:visible');
    await view.locator('.actrow').first().waitFor();
    if (!before) {
      const rail = view.locator('.time-rail');
      await rail.waitFor({ state: 'visible' });
      for (let i = 0; i < 100; i++) {
        await view.evaluate((el) => el.scrollBy(0, el.clientHeight - 30));
        await page.waitForTimeout(35);
        const oldest = Number(await view.locator('.actrow').last().getAttribute('data-at'));
        if (Date.now() - oldest > 8 * 86400000) break;
      }
      const oldest = await view.locator('.actrow').last().getAttribute('data-at');
      assert(Number(oldest) < Date.now() - 7 * 86400000, 'expected older activity');
      const keys = await view
        .locator('.actrow')
        .evaluateAll((nodes) => nodes.map((n) => n.dataset.key));
      assert.equal(keys.length, new Set(keys).size, 'duplicate rows');
      const box = await rail.boundingBox();
      const scroll = await view.evaluate((el) => el.scrollTop);
      await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.2);
      await page.waitForTimeout(400);
      assert.notEqual(
        await view.evaluate((el) => el.scrollTop),
        scroll,
        'rail did not move reading position',
      );
    } else await view.evaluate((el) => el.scrollBy(0, el.clientHeight * 0.8));
    if (out)
      await page.screenshot({
        path: `${out}/${before ? 'before' : 'after'}-${width}.png`,
      });
    await ctx.close();
  }
  console.log(`ok activity timeline browser${before ? ' baseline' : ''}`);
} finally {
  await browser?.close();
  server.kill();
}
