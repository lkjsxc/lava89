// Real zap sheet interactions on the mock Worker, with the three lead review sizes.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const here = new URL('..', import.meta.url).pathname;
const chrome =
  process.env.LAVA89_CHROME ??
  join(
    process.env.HOME,
    '.cache/ms-playwright',
    readdirSync(join(process.env.HOME, '.cache/ms-playwright'))
      .filter((n) => /^chromium-\d+$/.test(n))
      .sort()
      .at(-1),
    'chrome-linux64/chrome',
  );
const sheet = process.argv.find((a) => a.startsWith('--sheet='))?.slice(8);
const server = spawn(
  process.execPath,
  [here + 'scripts/serve.ts', '--port=0', '--test-relay=ws://127.0.0.1:1'],
  { stdio: 'pipe' },
);
const base = await new Promise((ok, bad) => {
  server.stdout.once('data', (data) => ok(String(data).trim()));
  server.once('error', bad);
});
const browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
const shots = [];
async function run(name, width, theme, flow, language = 'en') {
  const ctx = await browser.newContext({
    viewport: { width, height: width < 600 ? 700 : 760 },
    colorScheme: theme,
    hasTouch: width < 600,
  });
  try {
    await ctx.route('**/*', (r) =>
      r.request().url().startsWith(base) ? r.continue() : r.fulfill({ status: 204, body: '' }),
    );
    await ctx.routeWebSocket('**/*', (route) => route.close());
    await ctx.addInitScript(
      ([wallet, lang]) => {
        localStorage.setItem('lkjstr:mock', JSON.stringify({ live: false, wallet }));
        localStorage.setItem('lkjstr:settings', JSON.stringify({ language: lang }));
        localStorage.setItem(
          'lkjstr:layout:main',
          JSON.stringify({ type: 'pane', id: 'nutzap-check', tabs: ['global'], active: 'global' }),
        );
        window.__posts = [];
        const post = Worker.prototype.postMessage;
        Worker.prototype.postMessage = function (msg, ...rest) {
          if (msg?.t === 'wallet.command') window.__posts.push(msg.command);
          return post.call(this, msg, ...rest);
        };
      },
      [name, language],
    );
    const page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(base);
    const actions = page.locator('.view[data-kind="global"]:visible .note .a-zap');
    await actions.first().waitFor();
    let index = 0;
    for (const [i, text] of (await actions.allTextContents()).entries()) {
      if (/^\s*\d+\s*$/.test(text) && Number(text) > 0 && Number(text) < 900) {
        index = i;
        break;
      }
    }
    const note = actions.nth(index);
    const initial = Number((await note.textContent()).trim());
    assert.ok(initial > 0 && initial < 900, 'fixture has Lightning receipts');
    await note.click();
    const zap = page.locator('.view[data-kind="zap"]:visible');
    await zap.locator('.zap-form').waitFor();
    const shot = async (label, view = zap) => {
      const g = await view.evaluate((el) => ({
        over: el.scrollWidth - el.clientWidth,
        page: document.documentElement.scrollWidth - innerWidth,
        text: el.textContent,
      }));
      assert.ok(g.over <= 1 && g.page <= 1, label + ': horizontal overflow');
      assert.ok(!/\{\w+\}|undefined|\[object/.test(g.text), label + ': untranslated field');
      if (sheet && language === 'en')
        shots.push({ label, width, theme, png: await page.screenshot() });
    };
    await flow(page, zap, shot, initial, index);
    console.log('ok nutzap mock', name, width, theme, language);
  } finally {
    await ctx.close();
  }
}
const method = (zap) => zap.locator('.zap-method');
const primary = (zap) => zap.locator('.zap-form button[type=submit]');
const waitText = (loc, text) => loc.getByText(text, { exact: true }).waitFor();
try {
  for (const [width, theme] of [
    [390, 'light'],
    [1440, 'light'],
    [390, 'dark'],
  ]) {
    await run('nutzapReady', width, theme, async (page, zap, shot, initial, index) => {
      await method(zap).waitFor();
      await zap.locator('.zap-receipt').first().waitFor();
      assert.equal(await zap.locator('.zap-receipt').count(), 1);
      await zap.getByRole('button', { name: '21 sats', exact: true }).click();
      await zap.locator('.zap-comment').fill('Thanks for the note!');
      await primary(zap).click();
      await waitText(zap, 'Zapped 21 sats with ecash');
      await zap.locator('.zap-receipt').filter({ hasText: '21 sats ecash' }).waitFor();
      assert.equal(await zap.locator('.zap-receipt').count(), 2);
      await shot('Fresh sender');
      await page.waitForTimeout(8500);
      assert.equal(await zap.locator('.zap-receipt').count(), 2);
      await waitText(zap, 'Zaps · ' + (initial + 21) + ' sats');
      assert.match(await zap.locator('.zap-receipt').first().innerText(), /21 sats ecash/);
      const styles = await zap.locator('.zap-receipt-amount').evaluateAll((rows) =>
        rows.map((row) => {
          const style = getComputedStyle(row);
          return [style.color, style.fontWeight];
        }),
      );
      assert.deepEqual(
        styles[0],
        styles[1],
        'ecash and Lightning amount use identical colour and weight',
      );
      const labelColor = await zap
        .locator('.zap-share small')
        .evaluate((el) => getComputedStyle(el).color);
      assert.notEqual(labelColor, styles[0][0], 'only method label is muted');
      await shot('Mixed list');
      await page.getByText('Global', { exact: true }).first().click();
      const global = page.locator('.view[data-kind="global"]:visible');
      const action = global.locator('.note .a-zap').nth(index);
      await action.waitFor();
      assert.equal(Number((await action.textContent()).trim()), initial + 21);
      await shot('Action total', global);
    });
  }
  if (sheet) {
    const page = await browser.newPage({ viewport: { width: 1450, height: 800 } });
    const cell = (s) =>
      `<figure class="w${s.width}"><img src="data:image/png;base64,${s.png.toString('base64')}"></figure>`;
    const rows = [...new Set(shots.map((s) => s.label))].map((label) => {
      const pick = (width, theme) =>
        shots.find((s) => s.label === label && s.width === width && s.theme === theme);
      return `<section><h2>${label}</h2>${cell(pick(390, 'light'))}${cell(pick(390, 'dark'))}${cell(pick(1440, 'light'))}</section>`;
    });
    await page.setContent(
      `<style>body{margin:8px;font:13px system-ui;background:#888}section{display:flex;gap:8px;align-items:flex-start;margin-bottom:8px}h2{width:80px;margin:0;font-size:13px}figure{margin:0}img{display:block;border:1px solid #666}.w390 img{width:244px}.w1440 img{width:720px}</style>${rows.join('')}`,
    );
    await page.screenshot({ path: sheet, fullPage: true });
    await page.close();
  }
} finally {
  await browser.close();
  server.kill();
}
