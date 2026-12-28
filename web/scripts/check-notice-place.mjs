// Where a notice about a follow stands, and what a failed one says (owner Post 437836): in the tile it was made in,
// never over the composer's buttons, with the reason in full and a way to close it. The mock engine has no cancel
// window, so the real notice component is mounted over the mock workspace with rows this check writes.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const shots = process.env.LAVA89_SHOTS;
const harness = await build({
  stdin: {
    contents: `
      import { createSignal } from './src/shared/signal.ts';
      import { setLang } from './src/shared/i18n.ts';
      import { mountActionWindows } from './src/views/action-window.ts';
      import { toast } from './src/views/parts.ts';
      setLang(document.documentElement.lang);
      const rows = createSignal([]), pressed = [];
      const note = (kind) => (req) => pressed.push(kind + ' ' + req);
      const root = document.querySelector('.wm'), layer = document.querySelector('.layer');
      mountActionWindows({ root, layer }, {
        accounts: createSignal({ accounts: [] }),
        actionWindows: { rows, cancel: note('cancel'), retry: note('retry'), dismiss: note('dismiss') },
      });
      window.notices = { set: (next) => rows.set(next), pressed, toast: (text) => toast(layer, text) };`,
    resolveDir: new URL('..', import.meta.url).pathname,
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  write: false,
});
const server = spawn(process.execPath, ['scripts/serve.ts', '--port=0'], { stdio: 'pipe' });
let browser;

const label = { verb: 'follow', target: 'lava89 bot' };
const row = (req, phase, more) => ({ req, account: 'a', label, phase, ...more });
const overlap = (a, b) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

async function run(base, { width, lang, theme }) {
  const phone = width === 390;
  const context = await browser.newContext({
    viewport: { width, height: phone ? 844 : 900 },
    hasTouch: phone,
    colorScheme: theme,
    locale: lang === 'ja' ? 'ja-JP' : 'en-US',
  });
  try {
    await context.route('**/*', (r) => {
      const url = r.request().url();
      if (url === `${base}/notice-harness.js`)
        return r.fulfill({ contentType: 'text/javascript', body: harness.outputFiles[0].text });
      return url.startsWith(base) ? r.continue() : r.fulfill({ status: 204 });
    });
    await context.routeWebSocket('**/*', (s) => s.close());
    await context.addInitScript(() =>
      localStorage.setItem('lkjstr:mock', JSON.stringify({ live: false })),
    );
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.setDefaultTimeout(12000);
    await page.goto(base);
    await page.locator('.view[data-kind="home"] .list > .note').first().waitFor();
    await page.addScriptTag({ url: '/notice-harness.js', type: 'module' });
    await page.waitForFunction(() => window.notices);
    const set = (rows) => page.evaluate((next) => window.notices.set(next), rows);
    const shot = async (name) =>
      shots && page.screenshot({ path: `${shots}/notice-${name}-${width}-${lang}.png` });
    const stack = page.locator('.action-windows');
    const cur = () => page.locator('.pane.cur').getAttribute('data-pane');
    const inTile = async (id) => {
      const tile = await page.locator(`.pane[data-pane="${id}"]`).boundingBox();
      const box = await stack.boundingBox();
      return box.x >= tile.x && box.x + box.width <= tile.x + tile.width;
    };
    const clear = async (what, box) => {
      await page.waitForTimeout(100);
      for (const el of await page.locator('.wm :is(.cbar, .compose > .cresult):visible').all()) {
        const control = await el.boundingBox();
        assert(
          !control || !overlap(await box.boundingBox(), control),
          `${what} is over the composer`,
        );
      }
    };

    await page.locator('.view[data-kind="home"] .note time').first().click({ trial: true });
    await page.locator('.view[data-kind="home"] .note .nhead').first().dispatchEvent('pointerdown');
    const home = await cur();
    const deadline = await page.evaluate(() => Date.now() + 12000);
    await set([row('1', 'pending', { deadline })]);
    await stack.waitFor();
    assert(await inTile(home), 'the notice stands in the tile the follow was made in');
    if (!phone) {
      await page.locator('.view[data-kind="compose"]:visible textarea').click();
      assert.notEqual(await cur(), home);
      await page.waitForTimeout(100);
      assert(await inTile(home), 'and stays there when the reader turns to the composer');
    }
    await set([row('1', 'failed', { error: { code: 'rejected', message: 'blocked: slow down' } })]);
    const failed = stack.locator('[data-action-phase="failed"]');
    const words = await failed.locator('.action-window-text').innerText();
    assert(words.includes('blocked: slow down') && words.includes('lava89 bot'), words);
    for (const el of await failed.locator('[role="status"]').all())
      assert(
        await el.evaluate(
          (e) => e.scrollWidth <= e.clientWidth + 1 || getComputedStyle(e).display === 'inline',
        ),
      );
    await clear('the failed notice', stack);
    for (const el of await page.locator('.strip:visible, .bar').all())
      assert(
        !overlap(await stack.boundingBox(), await el.boundingBox()),
        'it is over a row of tabs',
      );
    await shot('failed');
    const buttons = failed.getByRole('button');
    assert.equal(await buttons.count(), 2, 'Close and Retry');
    for (const button of await buttons.all()) await button.click();
    assert.deepEqual(await page.evaluate(() => window.notices.pressed), ['dismiss 1', 'retry 1']);

    if (!phone) {
      // A change made while the composer's own tile is the current one still leaves its controls alone.
      await set([]);
      await page.locator('.view[data-kind="compose"]:visible textarea').click();
      const compose = await cur();
      await set([row('2', 'pending', { deadline: deadline + 60000 }), row('0', 'sending')]);
      await stack.waitFor();
      assert(await inTile(compose));
      await clear('the stack', stack);
      await shot('composer');
      await page
        .locator('.view[data-kind="compose"]:visible > .cresult')
        .first()
        .evaluate((el) => {
          el.hidden = false;
          el.textContent = 'Sent · reached 5 of 6 relays';
        });
      await clear('the stack, after the delivery line came,', stack);
    }
    await set([]);
    await page.evaluate(() =>
      window.notices.toast('No relay could be reached, so nothing was sent.'),
    );
    await clear('a toast', page.locator('.toasts'));
    assert.deepEqual(errors, []);
    console.log(`ok notice place ${width} ${lang}`);
  } finally {
    await context.close();
  }
}

try {
  const base = String((await once(server.stdout, 'data'))[0])
    .trim()
    .replace(/\/$/, '');
  browser = await chromium.launch({
    executablePath: process.env.LAVA89_CHROME || chromium.executablePath(),
    args: ['--no-sandbox'],
  });
  await run(base, { width: 1440, lang: 'ja', theme: 'dark' });
  await run(base, { width: 390, lang: 'ja', theme: 'dark' });
  await run(base, { width: 1440, lang: 'en', theme: 'light' });
} finally {
  await browser?.close();
  if (server.exitCode === null && server.signalCode === null) {
    server.kill();
    await once(server, 'exit');
  }
}
