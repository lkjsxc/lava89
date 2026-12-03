// Mock browser check of the followed articles on the Articles home (docs/articles.md), at 390 and 1440 wide:
// followed cards are the body and start on the first screen, the reader's own article is not among them,
// scrolling loads an older page, Write opens and returns, and nothing overflows sideways.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { browserTmp } from './browser-tmp.ts';

const here = new URL('..', import.meta.url).pathname;
process.env.TMPDIR = browserTmp(process.env.TMPDIR ?? `${here}../tmp/temp`);
mkdirSync(process.env.TMPDIR, { recursive: true });
const chrome =
  process.env.LAVA89_CHROME ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;
const OWN = '長い文章を書く場所';
const server = spawn(
  process.execPath,
  [`${here}scripts/serve.ts`, '--port=0', '--test-relay=ws://127.0.0.1:1'],
  { stdio: 'pipe' },
);
let browser;
let failure;
try {
  const base = await new Promise((done, fail) => {
    server.stdout.once('data', (d) => done(String(d).trim()));
    server.once('error', fail);
    server.once('exit', (code) => fail(new Error(`server exited ${code}`)));
  });
  browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ]) {
    const ctx = await browser.newContext({ viewport: { width, height } });
    await ctx.route('**/*', (route) =>
      route.request().url().startsWith(base)
        ? route.continue()
        : route.fulfill({ status: 204, body: '' }),
    );
    await ctx.routeWebSocket('**/*', (socket) => socket.close());
    await ctx.addInitScript(() => localStorage.setItem('lkjstr:mock', '{"live":false}'));
    const page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(base);
    await page.waitForSelector('.note');
    await page.keyboard.press('Alt+Shift+N');
    await page.keyboard.type('Articles');
    await page
      .locator('.ncard > b')
      .getByText(/^Articles$/)
      .first()
      .click();
    const view = page.locator('.view[data-kind="articles"]:visible');
    const cards = view.locator('.ahome > .list .acard');
    await cards.first().waitFor();
    const tag = `${width}:`;
    // Followed cards are the body: the first one starts on the first screen, below a compact bar.
    const first = await cards.first().boundingBox();
    assert.ok(first && first.y < height * 0.4, `${tag} first card starts at ${first?.y}`);
    assert.equal(await view.locator('.ahome-bar .btn').count(), 1, `${tag} one Write button`);
    assert.ok(
      !(await view.innerText()).includes(OWN),
      `${tag} own article is not in the followed list`,
    );
    const before = await cards.count();
    assert.ok(before >= 4, `${tag} followed cards present (${before})`);
    // Scrolling loads an older page.
    const scroller = view.locator('.ahome').evaluateHandle((el) => el.parentElement);
    for (let i = 0; i < 12 && (await cards.count()) <= before; i++) {
      await (await scroller).evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
      await page.waitForTimeout(250);
    }
    const after = await cards.count();
    assert.ok(after > before, `${tag} scrolling loads an older page (${before} -> ${after})`);
    await (await scroller).evaluate((el) => {
      el.scrollTop = 0;
    });
    // Yours holds the reader's own article, never mixed into the followed list.
    await view.locator('.pkind').nth(1).click();
    await view.locator('.ahome-yours .acard').first().waitFor();
    assert.ok(
      (await view.locator('.ahome-yours').innerText()).includes(OWN),
      `${tag} own article in Yours`,
    );
    await view.locator('.pkind').nth(0).click();
    // Write opens and returns.
    await view.locator('.ahome-bar .btn').click();
    await view.locator('.wtitle').waitFor();
    await view.locator('.wback').click();
    await view.locator('.ahome-bar .btn').waitFor();
    await cards.first().waitFor(); // the list is drawn again after Write
    const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    const inner = await view.evaluate((el) => el.scrollWidth > el.clientWidth);
    assert.ok(!wide && !inner, `${tag} no horizontal overflow`);
    assert.deepEqual(errors, [], `${tag} page errors`);
    console.log(`${tag} ok (first card y=${Math.round(first.y)}, cards ${before} -> ${after})`);
    await ctx.close();
  }
} catch (e) {
  failure = e;
} finally {
  await browser?.close();
  server.kill();
}
if (failure) {
  console.error(failure);
  process.exit(1);
}
process.exit(0);
