// Compare the actual unsigned and signed Home rows on mouse and touch devices.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright-core';

const server = spawn(process.execPath, ['scripts/serve.ts', '--port=0'], { stdio: 'pipe' });
let browser;
async function measure(row) {
  // The immediate draft and its signer projection can replace the same row between locator resolution and measurement.
  for (let attempt = 0; attempt < 3; attempt++) {
    const box = await row.evaluate((n) => {
      if (!n.isConnected) return null;
      const rect = n.getBoundingClientRect();
      return {
        top: rect.top,
        height: rect.height,
        padding: getComputedStyle(n).padding,
        actions: n.querySelector('.acts').getBoundingClientRect().height,
      };
    });
    if (box) return box;
  }
  throw new Error('Pending row changed during every measurement');
}
try {
  const base = String((await once(server.stdout, 'data'))[0]).trim();
  browser = await chromium.launch({
    executablePath: process.env.LAVA89_CHROME || chromium.executablePath(),
    args: ['--no-sandbox'],
  });
  for (const width of [390, 1440]) {
    const touch = width === 390;
    const context = await browser.newContext({
      viewport: { width, height: touch ? 844 : 900 },
      hasTouch: touch,
      locale: 'en-US',
    });
    try {
      await context.route('**/*', (r) =>
        r.request().url().startsWith(base) ? r.continue() : r.fulfill({ status: 204 }),
      );
      await context.routeWebSocket('**/*', (s) => s.close());
      await context.addInitScript(() => {
        localStorage.setItem(
          'lkjstr:mock',
          JSON.stringify({ live: false, slow: { when: 'outlier', sign: 5000, relays: 3000 } }),
        );
      });
      const page = await context.newPage();
      page.setDefaultTimeout(12000);
      await page.goto(base);
      const home = page.locator('.view[data-kind="home"]');
      await home.locator('.list > .note').first().waitFor();
      if (touch) await page.locator('.pane.min .tab').tap();
      const composer = page.locator(touch ? '.post-layer' : '.view[data-kind="compose"]:visible');
      const content = 'A slow outlier post';
      await composer.locator('textarea').fill(content);
      if (touch) {
        await composer.locator('.cbar .btn.primary').tap();
        await page.locator('.post-head button').tap();
        await composer.waitFor({ state: 'detached' });
      } else {
        await composer.locator('textarea').press('Control+Enter');
      }
      const draft = home.locator('.home-draft[data-phase="signing"]', { hasText: content });
      await draft.waitFor();
      const before = await measure(draft);
      assert.equal(before.actions, touch ? 40 : 28);
      assert.equal(before.padding, '17px 12px 12px');
      const signed = home.locator('.list > .note[data-note]', { hasText: content });
      await signed.waitFor();
      await home.locator('.home-draft', { hasText: content }).waitFor({ state: 'detached' });
      const after = await measure(signed);
      assert.equal(after.padding, before.padding);
      assert.equal(after.actions, before.actions);
      assert(Math.abs(after.height - before.height) <= 1, JSON.stringify({ before, after }));
      assert(Math.abs(after.top - before.top) <= 1, JSON.stringify({ before, after }));
      console.log(`ok pending row ${width}: ${before.height}px -> ${after.height}px`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser?.close();
  if (server.exitCode === null && server.signalCode === null) {
    server.kill();
    await once(server, 'exit');
  }
}
