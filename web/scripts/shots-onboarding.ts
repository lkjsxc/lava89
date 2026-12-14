// Remove-join-page check: node scripts/shots-onboarding.ts <out dir>. Mock Worker, loopback only, a fresh browser
// context per size and language. Asserts that no Create account page is offered (menus, New tab search), that a
// stored layout discards it, and that Accounts' add flow still creates an account and shows the key
// backup. Writes the captures and sheet.png. LAVA89_CAPTURE_ONLY=1 captures without asserting (a before sheet).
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
const failures: string[] = [];
const capture = process.env.LAVA89_CAPTURE_ONLY === '1';
const fact = (name: string, ok: boolean, detail?: unknown): void => {
  if (!ok) failures.push(`${name} ${detail === undefined ? '' : JSON.stringify(detail)}`);
};
// A page card or menu item titled so; the search card that echoes the query is not one.
const PAGE = /^(create account|アカウント作成)$/i;
const stored = {
  type: 'pane',
  id: 'a',
  tabs: ['home', 'join'],
  active: 'join',
};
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
      const tag = `${width}-${lang}`;
      const fresh = async (layout?: object) => {
        const ctx = await browser.newContext({
          viewport: { width, height },
          locale: lang === 'ja' ? 'ja-JP' : 'en-US',
        });
        await ctx.route('**/*', (r) =>
          r.request().url().startsWith(base) ? r.continue() : r.fulfill({ status: 204, body: '' }),
        );
        await ctx.routeWebSocket('**/*', (s) => s.close());
        await ctx.addInitScript(
          ([l]) => {
            localStorage.setItem('lkjstr:mock', '{"live":false}');
            if (l && !sessionStorage.getItem('seeded')) {
              localStorage.setItem('lkjstr:layout:main', l);
              sessionStorage.setItem('seeded', '1');
            }
          },
          [layout ? JSON.stringify(layout) : ''],
        );
        const page = await ctx.newPage();
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
        await page.goto(base);
        return { ctx, page, errors };
      };
      const snap = async (page: Awaited<ReturnType<typeof fresh>>['page'], name: string) => {
        await page.waitForTimeout(300);
        const file = `${name}-${tag}`;
        await page.screenshot({ path: `${out}/${file}.png` });
        names.push(file);
      };
      // 1. New tab search offers no such page.
      {
        const { ctx, page } = await fresh();
        await page.waitForSelector('.note');
        for (const [i, q] of (lang === 'ja'
          ? ['アカウント作成', 'create account', 'sign up']
          : ['create account', 'sign up', 'アカウント作成']
        ).entries()) {
          await page.keyboard.press('Alt+Shift+N');
          await page.keyboard.type(q);
          await page.waitForTimeout(200);
          const cards = await page.locator('.ncard').allInnerTexts();
          fact(
            `${tag} New tab "${q}" offers no Create account page`,
            !cards.some((c) => PAGE.test(c.split('\n')[0] ?? '')),
            cards,
          );
          if (i === 0) await snap(page, '1-new-tab');
          await page.keyboard.press('Escape');
        }
        await ctx.close();
      }
      // 2. A stored layout discards the removed page, without errors.
      {
        const { ctx, page, errors } = await fresh(stored);
        await page.waitForSelector('.view');
        await page.waitForTimeout(500);
        const kinds = await page
          .locator('.view')
          .evaluateAll((v) => v.map((e) => (e as HTMLElement).dataset.kind));
        fact(
          `${tag} stored join layout leaves the original Home tab`,
          capture || (kinds.includes('home') && !kinds.includes('account')),
          kinds,
        );
        fact(
          `${tag} stored join layout has no join tab`,
          capture || !kinds.includes('join'),
          kinds,
        );
        fact(
          `${tag} stored join layout loads without errors`,
          capture || errors.length === 0,
          errors,
        );
        await snap(page, '2-stored-layout');
        await ctx.close();
      }
      // 3. Accounts' add flow creates an account and shows the key backup; the account menu has no such page.
      {
        const { ctx, page, errors } = await fresh();
        await page.waitForSelector('.note');
        await page.locator('.acct').click();
        const items = await page.getByRole('menuitem').allInnerTexts();
        fact(
          `${tag} account menu offers no Create account page`,
          !items.some((c) => PAGE.test(c)),
          items,
        );
        await snap(page, '3-account-menu');
        await page.getByRole('menuitem').last().click(); // Add account: the Login tab
        await page.locator('.view[data-kind="login"]:visible [data-f="create"]').click();
        await page.locator('.view[data-kind="account"]:visible [data-f="show"]:enabled').waitFor();
        await snap(page, '4-accounts-backup');
        fact(`${tag} backup prompt shown after create`, (await page.locator('.kbox').count()) > 0);
        await page.locator('.brand').click();
        const menu = await page.getByRole('menuitem').allInnerTexts();
        fact(`${tag} menu offers no Create account page`, !menu.some((c) => PAGE.test(c)), menu);
        fact(`${tag} no errors creating`, errors.length === 0, errors);
        await ctx.close();
      }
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
    `<!doctype html><meta charset="utf-8"><style>body{margin:12px;background:#eee;font:12px sans-serif}main{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;align-items:start}figure{margin:0}img{width:100%;display:block;border:1px solid #ccc}</style><main>${cards}</main>`,
  );
  const b2 = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
  const p2 = await b2.newPage({ viewport: { width: 2400, height: 900 } });
  await p2.goto(`file://${out}/sheet.html`);
  await p2.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
  await p2.screenshot({ path: `${out}/sheet.png`, fullPage: true });
  await b2.close();
  if (failures.length && !capture) throw new Error(`FAIL\n${failures.join('\n')}`);
  console.log(`ok remove-join-page ${names.length} shots`);
} finally {
  server.kill();
}
