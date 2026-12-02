// Create account review: node scripts/shots-onboarding.ts <out dir>. Mock Worker, loopback only, a fresh browser
// context per size and language; writes the captures and sheet.png (a contact sheet of all of them).
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { browserTmp } from './browser-tmp.ts';

const here = new URL('..', import.meta.url).pathname;
process.env.TMPDIR = browserTmp(process.env.TMPDIR ?? `${here}../tmp/temp`);
mkdirSync(process.env.TMPDIR, { recursive: true });
const out = process.argv[2] ?? `${here}../tmp/onboarding`;
mkdirSync(out, { recursive: true });
const chrome =
  process.env.LAVA89_CHROME ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;
const server = spawn(
  process.execPath,
  [`${here}scripts/serve.ts`, '--port=0', '--test-relay=ws://127.0.0.1:1'],
  { stdio: 'pipe' },
);
const names: string[] = [];
try {
  const base = await new Promise<string>((done, fail) => {
    server.stdout?.once('data', (d) => done(String(d).trim()));
    server.once('exit', (c) => fail(new Error(`server exited ${c}`)));
  });
  const browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ] as const)
    for (const lang of ['en', 'ja'] as const) {
      const ctx = await browser.newContext({
        viewport: { width, height },
        locale: lang === 'ja' ? 'ja-JP' : 'en-US',
        permissions: ['clipboard-read', 'clipboard-write'],
      });
      await ctx.route('**/*', (r) =>
        r.request().url().startsWith(base) ? r.continue() : r.fulfill({ status: 204, body: '' }),
      );
      await ctx.routeWebSocket('**/*', (s) => s.close());
      await ctx.addInitScript(() => localStorage.setItem('lkjstr:mock', '{"live":false}'));
      const page = await ctx.newPage();
      const tag = `${width}-${lang}`;
      const snap = async (name: string) => {
        await page.waitForTimeout(300);
        const file = `${name}-${tag}`;
        await page.screenshot({ path: `${out}/${file}.png` });
        names.push(file);
      };
      await page.goto(base);
      await page.waitForSelector('.note');
      await page.keyboard.press('Alt+Shift+N');
      await page.keyboard.type(lang === 'ja' ? 'アカウント作成' : 'Create account');
      await page.locator('.ncard > b').first().click();
      const view = page.locator('.view[data-kind="join"]:visible').last();
      await view.locator('[data-f="join-make"]').waitFor();
      await snap('1-start');
      await view.locator('[data-f="join-make"]').click();
      await view.locator('[data-f="show"]:enabled').waitFor();
      await snap('2-key-created');
      await view.locator('[data-f="show"]').click();
      await view.locator('[data-f="copy"]').click();
      await snap('3-show-copy');
      await view.locator('[data-f="join-saved"]').click();
      await view.locator('[data-f="join-password"]').scrollIntoViewIfNeeded();
      await snap('4-password-closed');
      await view.locator('[data-f="join-password"]').click();
      await view.locator('.kpassword').waitFor();
      await snap('5-password-open');
      await view.locator('[data-f="join-go"]').scrollIntoViewIfNeeded();
      await snap('6-ready');
      await ctx.close();
    }
  await browser.close();
  const cards = names
    .map(
      (n) =>
        `<figure><figcaption>${n}</figcaption><img src="data:image/png;base64,${readFileSync(`${out}/${n}.png`).toString('base64')}"></figure>`,
    )
    .join('');
  writeFileSync(
    `${out}/sheet.html`,
    `<!doctype html><meta charset="utf-8"><style>body{margin:12px;background:#eee;font:12px sans-serif}main{display:grid;grid-template-columns:repeat(6,1fr);gap:10px;align-items:start}figure{margin:0}img{width:100%;display:block;border:1px solid #ccc}</style><main>${cards}</main>`,
  );
  const b2 = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
  const p2 = await b2.newPage({ viewport: { width: 2400, height: 900 } });
  await p2.goto(`file://${out}/sheet.html`);
  await p2.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
  await p2.screenshot({ path: `${out}/sheet.png`, fullPage: true });
  await b2.close();
  console.log(`ok onboarding ${names.length} shots`);
} finally {
  server.kill();
}
