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
    const note = page.locator('.view[data-kind="global"]:visible .note .a-zap').first();
    await note.click();
    const zap = page.locator('.view[data-kind="zap"]:visible');
    await zap.locator('.zap-form').waitFor();
    const shot = async (label) => {
      const g = await zap.evaluate((el) => ({
        over: el.scrollWidth - el.clientWidth,
        page: document.documentElement.scrollWidth - innerWidth,
        text: el.textContent,
      }));
      assert.ok(g.over <= 1 && g.page <= 1, label + ': horizontal overflow');
      assert.ok(!/\{\w+\}|undefined|\[object/.test(g.text), label + ': untranslated field');
      if (sheet && language === 'en')
        shots.push({ label, width, theme, png: await page.screenshot() });
    };
    await flow(page, zap, shot);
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
    await run('nutzapReady', width, theme, async (page, zap, shot) => {
      await method(zap).waitFor();
      assert.equal(await method(zap).getByText('Ecash').getAttribute('aria-pressed'), 'true');
      await waitText(zap, 'You have 1,280 sats');
      await shot('Ecash');
      await method(zap).getByText('Lightning').click();
      await waitText(zap, 'Zap 100 sats');
      await shot('Lightning');
      await page.reload();
      await method(zap).waitFor();
      assert.equal(await method(zap).getByText('Lightning').getAttribute('aria-pressed'), 'true');
      await method(zap).getByText('Ecash').click();
      await zap.locator('.zap-amount').fill('1281');
      assert.ok(await primary(zap).isDisabled());
      const insufficient = zap.getByText(/Not enough balance at a mint/);
      await insufficient.waitFor();
      assert.ok(
        (await insufficient.boundingBox()).y >
          (await zap.getByText('You have 1,280 sats').boundingBox()).y,
      );
      await shot('Over balance');
      await zap.getByRole('button', { name: '21 sats', exact: true }).click();
      await zap.locator('.zap-comment').fill('fixture note zap');
      await primary(zap).click();
      await waitText(zap, 'Sending…');
      await shot('Sending');
      await waitText(zap, 'Zapped 21 sats with ecash');
      assert.equal(await zap.locator('.zap-payment:visible').count(), 0);
      const send = (await page.evaluate(() => window.__posts)).find((c) => c.type === 'send');
      assert.equal(send.amount, 21);
      assert.equal(send.unit, 'sat');
      assert.equal(send.maxFee, 0);
      assert.equal(send.comment, 'fixture note zap');
      assert.match(send.event, /^[a-f0-9]{64}$/);
      assert.match(send.recipient, /^[a-f0-9]{64}$/);
      await shot('Done');
    });
    await run('nutzapNoCommon', width, theme, async (page, zap, shot) => {
      await method(zap).waitFor();
      await zap.getByRole('button', { name: '21 sats', exact: true }).click();
      await zap.locator('.zap-comment').fill('kept');
      await primary(zap).click();
      await zap.getByText(/can't receive ecash/).waitFor();
      assert.equal(await zap.locator('.zap-comment').inputValue(), 'kept');
      assert.equal(await primary(zap).textContent(), 'Zap 21 sats with ecash');
      await shot('No common mint');
    });
    await run('nutzapMissing', width, theme, async (page, zap, shot) => {
      await waitText(zap, 'Zap 100 sats');
      await page.waitForFunction(() => window.__posts.some((c) => c.type === 'nutzap-quote'));
      assert.equal(await method(zap).isVisible(), false);
      await shot('No 10019');
    });
  }
  await run('nutzapFeeOnly', 390, 'light', async (page, zap) => {
    await waitText(zap, 'Zap 100 sats');
    await page.waitForFunction(() => window.__posts.some((c) => c.type === 'nutzap-quote'));
    assert.equal(await method(zap).isVisible(), false);
  });
  await run(
    'nutzapReady',
    390,
    'light',
    async (_page, zap, shot) => {
      await method(zap).waitFor();
      assert.equal(
        await method(zap).getByText('エキャッシュ').getAttribute('aria-pressed'),
        'true',
      );
      await zap.getByRole('button', { name: '21 sats', exact: true }).click();
      await waitText(zap, 'エキャッシュで 21 sats をザップ');
      await primary(zap).click();
      await waitText(zap, 'エキャッシュで 21 sats をザップしました');
      await shot('Japanese');
    },
    'ja',
  );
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
