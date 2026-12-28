// A signed post whose record the engine lost: Home says no relay confirmed it, and Remove takes it away for good.
// The mock engine forgets its outbox on reload, which is the state under test.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright-core';

const shots = process.env.LAVA89_SHOTS;
const server = spawn(process.execPath, ['scripts/serve.ts', '--port=0'], { stdio: 'pipe' });
let browser;

async function run(base, { width, lang }) {
  const touch = width === 390;
  const context = await browser.newContext({
    viewport: { width, height: touch ? 844 : 900 },
    hasTouch: touch,
    locale: lang === 'ja' ? 'ja-JP' : 'en-US',
  });
  try {
    await context.route('**/*', (r) =>
      r.request().url().startsWith(base) ? r.continue() : r.fulfill({ status: 204 }),
    );
    await context.routeWebSocket('**/*', (s) => s.close());
    await context.addInitScript(() =>
      localStorage.setItem('lkjstr:mock', JSON.stringify({ live: false })),
    );
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    await page.goto(base);
    const home = page.locator('.view[data-kind="home"]');
    const composer = page.locator(touch ? '.post-layer' : '.view[data-kind="compose"]:visible');
    const ready = () => home.locator('.list > .note').first().waitFor();
    const compose = () => (touch ? page.locator('.pane.min .tab').tap() : undefined);
    const close = async () => {
      if (!touch) return;
      await page.locator('.post-head button').tap();
      await composer.waitFor({ state: 'detached' });
    };
    await ready();
    await compose();
    const text = 'unanswered test';
    await composer.locator('textarea').fill(text);
    await composer.locator('.cbar .btn.primary').click();
    await page.locator('.note', { hasText: text }).first().waitFor();
    await close();
    await page.reload();
    await ready();
    await compose(); // the composer owns the saved draft
    await close();
    const draft = home.locator('.home-draft', { hasText: text });
    const words = lang === 'ja' ? 'まだどのリレーからも' : 'No relay has confirmed it yet.';
    await draft.filter({ hasText: words }).waitFor();
    assert.equal(await draft.getAttribute('data-phase'), 'unconfirmed');
    const buttons = await draft.locator('.actions button').all();
    assert.equal(buttons.length, 3, 'Retry, Edit and Remove');
    for (const button of buttons) {
      const box = await button.boundingBox();
      assert(box && box.x >= 0 && box.x + box.width <= width, 'the button is on screen');
    }
    if (shots) await page.screenshot({ path: `${shots}/lost-note-${width}-${lang}.png` });
    await buttons[2].click();
    await draft.waitFor({ state: 'detached' });
    await page.reload();
    await ready();
    await compose();
    await page.waitForTimeout(1500); // longer than one outbox poll
    await close();
    assert.equal(await page.getByText(text).count(), 0, 'it stays away after a reload');
    console.log(`ok lost note ${width} ${lang}`);
  } finally {
    await context.close();
  }
}

try {
  const base = String((await once(server.stdout, 'data'))[0]).trim();
  browser = await chromium.launch({
    executablePath: process.env.LAVA89_CHROME || chromium.executablePath(),
    args: ['--no-sandbox'],
  });
  await Promise.all([
    run(base, { width: 390, lang: 'ja' }),
    run(base, { width: 1440, lang: 'en' }),
  ]);
} finally {
  await browser?.close();
  if (server.exitCode === null && server.signalCode === null) {
    server.kill();
    await once(server, 'exit');
  }
}
